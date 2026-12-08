import 'dotenv/config';
import { runSimouHybridProspectiveWorkerOnce } from './simouHybridProspectiveCollector.ts';

try {
  const result = await runSimouHybridProspectiveWorkerOnce();
  console.info('[Simou Hybrid Worker] Exit summary', result);
} catch (error) {
  console.error('[Simou Hybrid Worker] Invocation failed:', error);
  process.exitCode = 1;
}
