// Worker thread for the replayer (see replayer.ts).
import { parentPort } from 'node:worker_threads';
import { runJob, type ReplayJob } from './replayer';

parentPort!.on('message', async (job: ReplayJob) => {
  try {
    parentPort!.postMessage({ record: await runJob(job) });
  } catch (err) {
    parentPort!.postMessage({ error: (err as Error).message });
  }
});
