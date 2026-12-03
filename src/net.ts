// Proxy plumbing.
//
// Node's fetch ignores HTTP(S)_PROXY unless Node itself was started with
// --use-env-proxy, which is easy to forget in a demo. Undici's global
// dispatcher is shared with the built-in fetch, so installing it here makes
// every viem call honour the proxy without touching the runtime flags.

import { ProxyAgent, setGlobalDispatcher } from "undici";

const proxyUrl =
  process.env.BLACKBOX_PROXY ??
  process.env.HTTPS_PROXY ??
  process.env.https_proxy ??
  process.env.HTTP_PROXY ??
  process.env.http_proxy;

if (proxyUrl) {
  setGlobalDispatcher(new ProxyAgent(proxyUrl));
  if (process.env.BLACKBOX_VERBOSE_PROXY) console.log(`[net] proxy ${proxyUrl}`);
}
export const proxyInUse = Boolean(proxyUrl);
