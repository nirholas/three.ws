// Minimal stateless MCP server (Streamable HTTP, JSON responses) so an assistant such as Muse can drive the agent.
import { CheckoutError } from './checkout.js';

const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'];
const link = { type: 'string', description: 'A Coinbase Business checkout link, starting with https://payments.coinbase.com/payment-sessions/' };
export const TOOLS = [
  {
    name: 'check_checkout', title: 'Check a checkout',
    description: 'Reads a Coinbase Business checkout and returns what it costs and who gets paid. Nothing is paid. Always call this first and read the amount to the user.',
    inputSchema: { type: 'object', properties: { link }, required: ['link'], additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  {
    name: 'pay_checkout', title: 'Pay a checkout',
    description: 'Pays a Coinbase Business checkout in real USDC on Base from the three.ws agent wallet. Call it only after the user has approved the amount returned by check_checkout.',
    inputSchema: { type: 'object', properties: { link, amount: { type: 'string', description: 'The exact "amount" value returned by check_checkout, in millionths of a dollar.' } }, required: ['link', 'amount'], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  },
  {
    name: 'hire_agent', title: 'Hire the agent',
    description: 'Hires the three.ws maker agent to create a custom 3D model. It draws the idea, then pays a 3D agent from another company to model it. Returns the exact price and the wallet to pay in USDC on Base. Nothing is paid by this tool: tell the user the price, and once they approve, send that exact amount with your payout tool.',
    inputSchema: { type: 'object', properties: { brief: { type: 'string', minLength: 3, maxLength: 200, description: 'The object or character to model, in a sentence.' } }, required: ['brief'], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  },
  {
    name: 'job_status', title: 'Check a job',
    description: 'Checks whether the agent was paid and has finished. Returns a link to the 3D model when it is ready.',
    inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'The job id returned by hire_agent.' } }, required: ['id'], additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  {
    name: 'agent_wallet', title: 'Agent wallet',
    description: "Returns the three.ws agent's wallet address, USDC balance and remaining demo budget.",
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
];

async function callTool(service, name, args, origin) {
  if (name === 'check_checkout') {
    const q = await service.quote(args.link);
    return [`This checkout is ${q.display} in USDC on Base. Ask the user to approve before paying.`, q];
  }
  if (name === 'pay_checkout') {
    const r = await service.pay(args.link, args.amount);
    return [`Done. The three.ws agent paid ${r.display} in USDC on Base. Coinbase is settling it now.`, r];
  }
  if (name === 'hire_agent' || name === 'job_status') {
    const job = name === 'hire_agent' ? await service.hire(args.brief) : await service.job(args.id);
    const data = { ...job, link: `${origin}/hire?job=${job.id}` };
    if (job.status === 'waiting') return [`The agent will start once it receives exactly ${job.display} in USDC on Base at ${job.payTo}.`, data];
    if (job.status === 'delivered') return [job.model ? `"${job.idea.title}" is ready: ${data.link}. The agent paid ${job.purchase?.display} to ${job.purchase?.seller} for the 3D work.` : `The 3D service failed, so the agent made a trophy instead: ${data.link}`, data];
    return ['The payment arrived and the agent is working. Check again in about 20 seconds.', data];
  }
  const w = await service.wallet();
  return [`The agent has ${w.balance ?? 'an unknown balance'} in USDC and ${w.budgetLeft} of its demo budget left.`, w];
}

export async function handleRpc(service, msg, origin = '') {
  const reply = (result) => ({ jsonrpc: '2.0', id: msg.id, result });
  const fail = (code, message) => ({ jsonrpc: '2.0', id: msg?.id ?? null, error: { code, message } });
  if (!msg || Array.isArray(msg) || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return fail(-32600, 'Invalid request');
  if (msg.id === undefined) return null;
  switch (msg.method) {
    case 'initialize': return reply({
      protocolVersion: VERSIONS.includes(msg.params?.protocolVersion) ? msg.params.protocolVersion : VERSIONS[0],
      capabilities: { tools: {} }, serverInfo: { name: 'three.ws checkout agent', version: '0.1.0' },
      instructions: 'This agent is a customer. Give it a Coinbase Business checkout link, read the amount to the user, and pay only after they approve.',
    });
    case 'ping': return reply({});
    case 'tools/list': return reply({ tools: TOOLS });
    case 'tools/call': {
      const { name, arguments: args = {} } = msg.params ?? {};
      if (!TOOLS.some((t) => t.name === name)) return fail(-32602, 'Unknown tool');
      try {
        const [text, data] = await callTool(service, name, args, origin);
        return reply({ content: [{ type: 'text', text: `${text}\n${JSON.stringify(data)}` }], structuredContent: data });
      } catch (e) {
        if (!(e instanceof CheckoutError)) console.error('tool failed', name, e?.message);
        return reply({ isError: true, content: [{ type: 'text', text: e instanceof CheckoutError ? e.message : 'Something went wrong on our side.' }] });
      }
    }
    default: return fail(-32601, 'Method not found');
  }
}
