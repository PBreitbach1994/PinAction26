/// <reference lib="webworker" />
import { initPhysics } from '@pinaction/core';
import { solve, type CoachReply, type CoachRequest } from './coach';

const ready = initPhysics();

self.onmessage = async (e: MessageEvent<CoachRequest>) => {
  let reply: CoachReply;
  try {
    reply = solve(await ready, e.data);
  } catch (err) {
    reply = { id: e.data.id, line: null, error: (err as Error).message };
  }
  (self as unknown as DedicatedWorkerGlobalScope).postMessage(reply);
};
