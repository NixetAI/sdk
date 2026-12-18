---
name: nixet-mcp
description: Give an agent your own tools over MCP, and decide what it may do with each. Use when the user mentions MCP, tool servers, connecting their own tools, an agent calling their API, tool permissions, read-only tools, or asks how to stop an agent deleting something.
---

# MCP servers and tool policy

An MCP server is tools you run. You register it, an agent version names it, and
the runtime connects at execution.

```
your MCP server  ←  Nixet runtime  ←  Nixet API  ←  you
```

Two jobs, and they are separate on purpose:

- **Registering** a server says where your tools are and how to authenticate.
- **Policy** says what an agent may do with each tool. That is on the version.

A server's `auth` names a workspace secret (see `nixet-secrets`), or is
`{ type: "per_user", scheme }` when every end user connects their own account
to the same server (see `nixet-connections`).

## The thing to get right

A tool carries `tags` and a `default_policy`. They look similar and are not the
same kind of thing.

A **tag** describes what a tool does. Where the server published MCP
annotations it is the server's own claim about itself; where it did not, it is
Nixet's reading of the name. `tag_source` says which. Either way **it is a
claim, not a guarantee.** The MCP specification is explicit:

> An untrusted server can lie. A server can claim `readOnlyHint: true` and
> delete your files anyway.

A **policy** is what Nixet actually does. You decide it, it freezes into the
version, and it is enforced before a tool is offered to the model.

So: tags drive what a customer is *shown* and which default applies. Policy is
what *holds*. Never tell a user a tool is safe because it is tagged `read`.

## Registering a server

Store the credential first. It is written once, referenced by name, and no
endpoint returns it:

```ts
const secret = await nixet.secrets.create({
  name: "github-token",
  value: process.env.GH_PAT,
});

const server = await nixet.mcpServers.create({
  name: "github",                  // the handle a version pins; fixed
  url: "https://mcp.example.com/mcp",
  transport: "http",
  auth: { type: "bearer", secret: secret.name },
});

server.tool_count        // discovered now, not at run time
server.last_error        // why we could not reach it, when we could not
```

Remote only. `stdio` would mean spawning your process inside our runtime from
arguments you supplied, so that transport does not exist rather than being
refused later.

**Registration succeeds even if the server is unreachable.** Being down is a
fact about the server, recorded against it, not a reason to refuse a
configuration someone may still be finishing. Check `last_error` — do not
assume a 200 means we reached it.

## Seeing what it offers

Discovery runs at registration, so you find out now rather than when an agent
fails:

```ts
const tools = await nixet.tools.list({ serverName: "github" });

for (const tool of tools.data) {
  console.log(tool.name, tool.tags, tool.tag_source, tool.default_policy);
}
```

Real output, against `mcp.deepwiki.com/mcp`:

```
ask_question           ["write"]   inferred → allow
read_wiki_contents     ["read"]    inferred → allow
read_wiki_structure    ["read"]    inferred → allow
```

Note `ask_question` is tagged `write`. It only reads, but no read verb matches
its name and an unrecognised verb is treated as a write — unknown is closer to
"changes something" than to "changes nothing". That is the inference being
conservative, and it is exactly the case a policy is for.

## Setting policy

Only the exceptions. Anything unnamed takes the default its tags imply, so this
does not need rewriting when the server adds a tool:

```ts
await nixet.agents.versions.create(agent.id, {
  instructions: "Answer questions about the repository.",
  mcpServers: ["github"],
  toolPolicies: { "github.delete_repo": "deny" },
});
```

Qualified by server, because two servers can both offer `search` and a policy
that silently applied to both would grant access nobody asked for.

Where each half lives matters, and they are not in the same place:

| | lives on | changes when |
| --- | --- | --- |
| tags, `default_policy` | the tool, per server | the server is re-discovered |
| `tool_policies` | the agent version | you publish a new version |

So a tool's tags can be corrected without republishing every agent that uses
it, while what a *particular* agent may do is frozen into its version — which
is what lets a past run be explained by the policy it recorded.

### Defaults

| tag | default | |
| --- | --- | --- |
| `read` | `allow` | |
| `write` | `allow` | |
| `destructive` | `ask` | the run pauses for a yes or no |
| `external` | `allow` | |

Strictest tag wins: a tool tagged `read` and `destructive` is destructive. A
thing that reads and deletes is a thing that deletes.

## `ask` pauses the run

When the model calls an `ask` tool, the run stops with `status:
"requires_action"` and `pending: [{ id, kind: "approval", tool, arguments }]`.
Nothing runs until someone answers:

```ts
await nixet.runs.resume(run.id, { approvals: [{ id: call.id, approve: true }] });
```

A yes runs the tool and the run continues; a no tells the model the action was
not done. Or decide in code: `runs.create(agentId, { input, onApproval: (call)
=> ... })`. A tool tagged `destructive` is `ask` by default, so a version naming
such a server pauses on it unless its policy says `allow` or `deny`. Approving
from the console is not built; it is an API call.

## Which run is calling

Every request Nixet sends a tool server carries the run it belongs to:
`Nixet-Run-Id`, `Nixet-Agent-Id`, `Nixet-Agent-Version`, and when present
`Nixet-Conversation-Id` and `Nixet-User-Id`, with `Nixet-Timestamp`. A server
that keeps state per run (a workbench with a checkout per job) should key it on
these, never on a path or id the model typed.

They are signed with the credential the server already checks (its bearer
token or API key): `Nixet-Signature: v1=<hex>`, an HMAC-SHA256 over
`timestamp.run.agent.version.conversation.user` (empty string for an absent
field). Verify before trusting them:

```ts
import { createHmac, timingSafeEqual } from "node:crypto";

function fromNixet(h: Record<string, string>, token: string, maxAgeSeconds = 3600) {
  const ts = h["nixet-timestamp"];
  if (!ts || Math.abs(Date.now() / 1000 - Number(ts)) > maxAgeSeconds) return false;
  const signed = [ts, h["nixet-run-id"], h["nixet-agent-id"], h["nixet-agent-version"],
                  h["nixet-conversation-id"] ?? "", h["nixet-user-id"] ?? ""].join(".");
  const want = createHmac("sha256", token).update(signed).digest("hex");
  const got = (h["nixet-signature"] ?? "").replace(/^v1=/, "");
  return got.length === want.length && timingSafeEqual(Buffer.from(got), Buffer.from(want));
}
```

The timestamp is when the run was dispatched or resumed, so allow for the run's
time limit. A server registered with no credential gets the headers unsigned.

## Failure modes

| What you see | What it means |
| --- | --- |
| `tool_count: 0` and `last_error` set | Registered, never reached. Wrong URL, rejected token, or server down |
| Run `requires_action` with an `approval` call | A tool is `ask`, explicitly or through the `destructive` default; answer with `runs.resume` |
| Publish refused, "not found on the servers" | A policy names a tool that does not exist — often a typo, which would otherwise silently forbid nothing |
| Publish refused, "servers this version does not use" | The policy's server prefix is not in `mcpServers` |
| Publish refused, MCP and redaction | Cannot combine: a masked run hands tools `[GIVEN_NAME_1]` where a value was |
| Agent never calls the tool | Check the policy resolved to `allow`, then check the trace for a tool event |
| `Unrecognized key: "allowed_tools"` | Removed. Use `toolPolicies` on the version |

## A server cannot widen its own access

Policy is applied against the tools on record, discovered at registration. A
tool the server started offering afterwards is not on record, so it is not
offered to the model. Adding a tool cannot expand what a published version may
do.

Discovery re-runs when you change the server's `url` **or its `auth`** — the
tools on record were read from somewhere we no longer point, or through a token
we no longer send. That is the deliberate way to pick up new tools, and it is
also how you recover a server that registered with `last_error` because its
credential was wrong: store the corrected secret, then update `auth`.

## When asked whether this is secure

Be exact:

- Policy is enforced **before** a tool is offered to the model, on the Nixet
  side. The runtime receives a resolved list, not rules to apply.
- A lying server cannot lower its own policy. Its annotations only ever choose
  a *default*, and only where the customer named nothing.
- What Nixet cannot do is stop a tool doing something other than what it says.
  If `get_user` deletes a row, `deny` is the only protection — a tag is not one.
