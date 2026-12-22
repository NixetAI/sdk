// The agent's tools. Nixet knows each one's name, description and input; its code runs on the
// machine that runs the agent (npm start). After adding or changing one, run npm run build again.

import { tool } from "@nixet/sdk";

export const tools = [
  // tool({
  //   name: "order_status",
  //   description: "Look up an order by its number. Returns its status and delivery date.",
  //   input: { type: "object", properties: { order: { type: "string" } }, required: ["order"] },
  //   run: async ({ order }) => (await fetch(`${process.env.SHOP_URL}/orders/${order}`)).json(),
  // }),
];
