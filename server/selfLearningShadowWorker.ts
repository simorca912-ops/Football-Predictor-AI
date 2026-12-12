import 'dotenv/config';
import { runSelfLearningShadowWorkerOnce } from './selfLearningShadowWorkerCore.ts';

try {
  const summary = await runSelfLearningShadowWorkerOnce();
  console.info('[Self-learning shadow worker] Invocation completed', summary);
} catch (error) {
  console.error('[Self-learning shadow worker] Invocation failed', error);
  process.exitCode = 1;
}
