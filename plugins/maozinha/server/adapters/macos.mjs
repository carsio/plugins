import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

// Contrato dos adaptadores: call(operation, parameters) -> objeto serializável.
// Novos sistemas implementam o mesmo contrato sem alterar as ferramentas MCP.
export class MacOSAdapter {
  #process;
  #pending = new Map();
  #counter = 0;
  #failed;
  constructor(executable) {
    this.#process = spawn(executable, [], { stdio: ['pipe', 'pipe', 'inherit'] });
    createInterface({ input: this.#process.stdout }).on('line', (line) => {
      try {
        const message = JSON.parse(line);
        const pending = this.#pending.get(message.id);
        if (!pending) return;
        this.#pending.delete(message.id);
        clearTimeout(pending.timer);
        if (message.error) pending.reject(new Error(message.error));
        else pending.resolve(message.result);
      } catch { this.#fail(new Error('Resposta inválida do adaptador macOS.')); }
    });
    this.#process.on('error', (error) => this.#fail(error));
    this.#process.stdin.on('error', (error) => this.#fail(error));
    this.#process.on('exit', () => this.#fail(new Error('Adaptador macOS encerrado. Reinicie a conexão MCP.')));
  }
  #fail(error) {
    this.#failed = error;
    for (const { reject, timer } of this.#pending.values()) { clearTimeout(timer); reject(error); }
    this.#pending.clear();
    this.#process.kill();
  }
  call(operation, parameters = {}) {
    if (this.#failed) return Promise.reject(this.#failed);
    const id = ++this.#counter;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        // Não repetir ações quando o resultado é incerto, nem executá-las depois do timeout.
        this.#fail(new Error('Tempo esgotado; resultado da ação incerto. Observe a interface antes de continuar e reinicie a conexão MCP.'));
      }, 20_000);
      this.#pending.set(id, { resolve, reject, timer });
      this.#process.stdin.write(`${JSON.stringify({ id, operation, parameters })}\n`);
    });
  }
  close() { this.#fail(new Error('Conexão encerrada.')); }
}
