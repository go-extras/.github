import { cleanupAppleSigning } from '../setup-apple-signing/lib.mjs';

try {
  const stateFile = process.env['INPUT_STATE-PATH'];
  if (!stateFile) throw new Error('state-path must come from setup-apple-signing in this job.');
  cleanupAppleSigning(stateFile);
} catch (error) {
  process.stderr.write(`Apple signing cleanup failed: ${error.message}\n`);
  process.exitCode = 1;
}
