import { cleanupAppleSigning } from './lib.mjs';

try {
  cleanupAppleSigning(process.env['STATE_state-path']);
} catch (error) {
  process.stderr.write(`Apple signing cleanup failed: ${error.message}\n`);
  process.exitCode = 1;
}
