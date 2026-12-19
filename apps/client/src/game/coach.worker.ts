/// <reference lib="webworker" />
import { initPhysics, testDrive } from '@pinaction/core';
import { solve, type CoachReply, type CoachRequest, type TestDriveReply, type TestDriveRequest } from './coach';

const ready = initPhysics();

self.onmessage = async (e: MessageEvent<CoachRequest | TestDriveRequest>) => {
  const post = (m: CoachReply | TestDriveReply) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m);
  const R = await ready;
  if ('kind' in e.data && e.data.kind === 'testDrive') {
    try {
      post({ id: e.data.id, results: testDrive(R, e.data) });
    } catch (err) {
      post({ id: e.data.id, results: null, error: (err as Error).message });
    }
    return;
  }
  const req = e.data as CoachRequest;
  try {
    post(solve(R, req));
  } catch (err) {
    post({ id: req.id, line: null, error: (err as Error).message });
  }
};
