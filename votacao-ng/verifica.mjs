// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Jeroen van de Graaf
// Lucent Votação NG: confere as provas das cédulas fora da linha principal da página (Web Worker),
// para a página não travar quando há muitas cédulas a conferir de uma vez.
import { checkPaper } from "./core.mjs";
self.onmessage = (e) => {
  const { id, tasks } = e.data, done = [];
  tasks.forEach((t, i) => {
    done.push([t.key, checkPaper(...t.args)]);
    self.postMessage({ id, progress: i + 1, total: tasks.length });
  });
  self.postMessage({ id, done });
};
