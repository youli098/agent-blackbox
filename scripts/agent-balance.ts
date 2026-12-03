#!/usr/bin/env node
// Print the agent wallet's Sepolia ETH balance (the wallet used for live swaps).
import { createPublicClient, http, formatEther } from "viem";
import { sepolia } from "viem/chains";
import { privateKeyToAccount } from "viem/accounts";
import { readFileSync } from "node:fs";

const pub = createPublicClient({ chain: sepolia, transport: http(process.env.SEPOLIA_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com") });
const file = process.env.AGENT_WALLET_FILE ?? "D:/text/hackathon-submission/agent-wallet.json";
const agent = privateKeyToAccount(JSON.parse(readFileSync(file, "utf8")).privateKey);
console.log("agent wallet:", agent.address, formatEther(await pub.getBalance({ address: agent.address })), "ETH");