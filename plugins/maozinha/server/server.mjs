export function createServer({ McpServer, z, adapter }) {
  const server = new McpServer({ name: 'maozinha', version: '0.1.0' });
  const pid = z.number().int().positive().max(2147483647);
  const coordinate = z.number().finite().min(-100000).max(100000);
  const reference = z.string().min(1).max(100);
  const modifiers = z.array(z.enum(['command', 'shift', 'option', 'control'])).max(4).default([]);
  function tool(name, description, inputSchema, operation, readOnly = false) {
    server.registerTool(name, {
      description, inputSchema,
      annotations: { readOnlyHint: readOnly, destructiveHint: !readOnly, idempotentHint: readOnly, openWorldHint: true },
    }, async (parameters) => {
      try {
        const result = await adapter.call(operation, parameters);
        if (result.image) {
          const { image, ...metadata } = result;
          return { content: [
            { type: 'text', text: JSON.stringify(metadata) },
            { type: 'image', data: image, mimeType: 'image/png' },
          ] };
        }
        return { content: [{ type: 'text', text: JSON.stringify(result) }] };
      } catch (error) {
        return { isError: true, content: [{ type: 'text', text: error.message }] };
      }
    });
  }
  tool('desktop_permissions', 'Consulta permissões macOS sem abrir diálogos e informa o caminho do executável.', {}, 'permissions', true);
  tool('desktop_request_permission', 'Solicita uma permissão no diálogo do macOS. A concessão depende do usuário nos Ajustes do Sistema.', {
    permission: z.enum(['accessibility', 'screen_capture']),
  }, 'request_permission');
  tool('desktop_apps', 'Lista aplicativos abertos e identifica o app em primeiro plano e seu PID.', {}, 'apps', true);
  tool('desktop_open_app', 'Abre ou ativa um app pelo bundle ID, por exemplo com.apple.TextEdit.', {
    bundleId: z.string().regex(/^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)+$/).max(255),
  }, 'open_app');
  tool('desktop_snapshot', 'Lê a árvore de acessibilidade do app (ou do app em primeiro plano). Retorna refs temporários, ações e coordenadas em pontos. Campos seguros têm valor omitido. Renove após alterações.', {
    pid: pid.optional(), maxDepth: z.number().int().min(1).max(15).default(8), maxNodes: z.number().int().min(1).max(1000).default(300),
  }, 'snapshot', true);
  tool('desktop_element_action', 'Atua em um ref do último snapshot: press, focus, set_value ou show_menu. O ref expira após uma ação, novo snapshot ou 60 segundos. Ativa o app correspondente.', {
    ref: reference, action: z.enum(['press', 'focus', 'set_value', 'show_menu']), value: z.string().max(20000).optional(),
  }, 'element_action');
  tool('desktop_click', 'Clica em coordenadas globais em pontos, origem no canto superior esquerdo da tela principal. expectedPid deve ser o app em primeiro plano. Use snapshot para obter pontos; imagens podem ter escala.', {
    expectedPid: pid, x: coordinate, y: coordinate, button: z.enum(['left', 'right']).default('left'), count: z.number().int().min(1).max(2).default(1),
  }, 'click');
  tool('desktop_type_text', 'Digita texto Unicode no campo focado, sem usar a área de transferência. Confira o campo com snapshot antes. Requer o PID em primeiro plano.', {
    expectedPid: pid, text: z.string().min(1).max(20000),
  }, 'type_text');
  tool('desktop_key', 'Pressiona tecla com modificadores opcionais. Teclas: a-z, 0-9, enter, tab, escape, space, backspace, delete, arrows (left/right/up/down), home, end, pageup, pagedown, f1-f12; símbolos US: - = [ ] \\ ; \' , . / `. Requer PID em primeiro plano.', {
    expectedPid: pid, key: z.string().min(1).max(12), modifiers,
  }, 'key');
  tool('desktop_scroll', 'Rola no ponto global indicado. dy positivo sobe, negativo desce; dx positivo move para a esquerda. Unidade: pixels de rolagem. Requer PID em primeiro plano.', {
    expectedPid: pid, x: coordinate, y: coordinate, dy: z.number().int().min(-10000).max(10000), dx: z.number().int().min(-10000).max(10000).default(0),
  }, 'scroll');
  tool('desktop_drag', 'Arrasta com botão esquerdo entre dois pontos globais. Requer PID em primeiro plano.', {
    expectedPid: pid, fromX: coordinate, fromY: coordinate, toX: coordinate, toY: coordinate, durationMs: z.number().int().min(100).max(3000).default(500),
  }, 'drag');
  tool('desktop_screenshot', 'Captura um monitor e retorna PNG com bounds globais em pontos e escala da imagem. Requer Gravação de Tela. screenIndex começa em 0; consulte screens em desktop_permissions.', {
    screenIndex: z.number().int().min(0).max(31).default(0), maxWidth: z.number().int().min(320).max(2560).default(1440),
  }, 'screenshot', true);
  return server;
}
