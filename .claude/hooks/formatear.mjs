// PostToolUse (Edit|Write): pasa Prettier solo por el archivo recién editado.
// Respeta .prettierignore. Nunca bloquea: lo que falle lo detecta `format:check`.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';

try {
  const proyecto = process.env.CLAUDE_PROJECT_DIR;
  const archivo = relative(
    proyecto,
    JSON.parse(readFileSync(0, 'utf8')).tool_input.file_path,
  );
  if (!archivo.startsWith('..') && !isAbsolute(archivo)) {
    const prettier = join(proyecto, 'node_modules/prettier/bin/prettier.cjs');
    execFileSync(
      process.execPath,
      [prettier, '--write', '--ignore-unknown', archivo],
      {
        cwd: proyecto,
        stdio: 'ignore',
      },
    );
  }
} catch {
  // Código a medio escribir o dependencias sin instalar: se deja como está.
}
