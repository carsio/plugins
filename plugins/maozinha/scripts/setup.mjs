import { prepare } from './runtime.mjs';
try {
  const { native } = await prepare();
  console.error(`Mãozinha preparado. Executável de acessibilidade: ${native}`);
} catch (error) {
  console.error(`Mãozinha: ${error.message}`);
  process.exitCode = 1;
}
