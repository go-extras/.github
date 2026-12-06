import { readInputs, setupAppleSigning } from './lib.mjs';

try {
  setupAppleSigning(readInputs());
} catch (error) {
  process.stderr.write(`Apple signing setup failed: ${error.message}\n`);
  process.exitCode = 1;
}
