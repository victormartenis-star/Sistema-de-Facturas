// PreToolUse (Edit|Write): impide editar los .env reales y las migraciones SQL
// que ya están en git. Salir con código 2 bloquea la edición y Claude lee el motivo.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { basename, dirname } from 'node:path';

const bloquear = (motivo) => {
  console.error(`Bloqueado: ${motivo}`);
  process.exit(2);
};

let archivo;
try {
  archivo = JSON.parse(readFileSync(0, 'utf8')).tool_input.file_path;
} catch {
  bloquear('no se pudo leer la entrada del hook proteger-archivos.');
}
if (!archivo) process.exit(0);

const nombre = basename(archivo).toLowerCase();
if (/^\.env(\.|$)/.test(nombre) && !nombre.endsWith('.example')) {
  bloquear(`${nombre} contiene secretos; lo edita el usuario a mano.`);
}

if (/[\\/]packages[\\/]db[\\/]drizzle[\\/][^\\/]+\.sql$/i.test(archivo)) {
  let confirmada = true;
  try {
    execFileSync('git', ['cat-file', '-e', `HEAD:./${basename(archivo)}`], {
      cwd: dirname(archivo),
      stdio: 'ignore',
    });
  } catch {
    confirmada = false;
  }
  if (confirmada) {
    bloquear(
      `${basename(archivo)} ya está en git; crea una migración nueva y aditiva.`,
    );
  }
}
