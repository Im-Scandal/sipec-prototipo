// Logger mínimo en formato JSON por línea (fácil de centralizar en producción).
function crearLogger(servicio, instancia) {
  const escribir = (nivel, msg, datos) => {
    const linea = { t: new Date().toISOString(), nivel, servicio, instancia, msg, ...(datos || {}) };
    (nivel === 'error' ? process.stderr : process.stdout).write(JSON.stringify(linea) + '\n');
  };
  return {
    info: (msg, datos) => escribir('info', msg, datos),
    warn: (msg, datos) => escribir('warn', msg, datos),
    error: (msg, datos) => escribir('error', msg, datos),
  };
}

module.exports = { crearLogger };
