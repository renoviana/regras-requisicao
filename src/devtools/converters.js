/*
 * Conversores de requisição (entrada HAR do DevTools) em código: Python (requests), JavaScript (fetch), cURL, PHP
 * (curl_*) e Go (net/http), com realce de sintaxe. Vieram do request2code (lib/converters.js), em português, com
 * três correções:
 * - headers do HTTP/2 que começam com ":" (`:authority`, `:method`…) não vão para o código: nenhuma biblioteca os aceita;
 * - o `Content-Length` também não: a biblioteca calcula, e o copiado fica errado quando o corpo muda;
 * - o fetch lê a resposta como texto e só tenta JSON depois (antes, `response.json()` quebrava em resposta que não é JSON).
 * Funções puras: carregadas por <script> no painel e por require nos testes.
 */
(function (root) {
  'use strict';

  const HEADERS_FORA = ['content-length'];

  /** Headers que vão para o código, sem os do HTTP/2 e sem o Content-Length. */
  function headersUteis(req) {
    return (req.headers || []).filter((h) => h && h.name && !h.name.startsWith(':') && !HEADERS_FORA.includes(h.name.toLowerCase()));
  }

  function separarCookies(req) {
    const headers = {};
    let cookie = null;
    for (const h of headersUteis(req)) {
      if (h.name.toLowerCase() === 'cookie') cookie = cookie ? `${cookie}; ${h.value}` : h.value;
      else headers[h.name] = h.value;
    }
    return { headers, cookie };
  }

  function tipoDoCorpo(headers) {
    const par = Object.entries(headers).find(([k]) => k.toLowerCase() === 'content-type');
    return par ? String(par[1]).toLowerCase() : '';
  }

  // ─── Python ─────────────────────────────────────────────────────────────────

  function pyStr(s) {
    const v = String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n').replace(/\r/g, '\\r');
    return `'${v}'`;
  }

  function pyDict(obj, indent = 4) {
    const pad = ' '.repeat(indent);
    const lines = ['{'];
    for (const [k, v] of Object.entries(obj)) lines.push(`${pad}${pyStr(k)}: ${pyStr(v)},`);
    lines.push('}');
    return lines.join('\n');
  }

  function jsonToPy(value, indent = 0) {
    const pad = ' '.repeat(indent);
    const inner = ' '.repeat(indent + 4);
    if (value === null) return 'None';
    if (typeof value === 'boolean') return value ? 'True' : 'False';
    if (typeof value === 'number') return String(value);
    if (typeof value === 'string') return pyStr(value);
    if (Array.isArray(value)) {
      if (!value.length) return '[]';
      return `[\n${value.map((v) => inner + jsonToPy(v, indent + 4)).join(',\n')},\n${pad}]`;
    }
    if (typeof value === 'object') {
      const keys = Object.keys(value);
      if (!keys.length) return '{}';
      return `{\n${keys.map((k) => `${inner}${pyStr(k)}: ${jsonToPy(value[k], indent + 4)}`).join(',\n')},\n${pad}}`;
    }
    return pyStr(value);
  }

  function harToPython(entry) {
    const req = entry.request;
    const lines = ['import requests', ''];
    const { headers, cookie } = separarCookies(req);
    const cookies = {};
    if (cookie) {
      for (const parte of cookie.split(';')) {
        const i = parte.indexOf('=');
        if (i > 0) cookies[parte.slice(0, i).trim()] = parte.slice(i + 1).trim();
      }
    }
    const ct = tipoDoCorpo(headers);
    if (Object.keys(headers).length) lines.push(`headers = ${pyDict(headers)}`, '');
    if (Object.keys(cookies).length) lines.push(`cookies = ${pyDict(cookies)}`, '');

    let corpo = '';
    if (req.postData) {
      const text = req.postData.text || '';
      if (ct.includes('json')) {
        try {
          lines.push(`json_data = ${jsonToPy(JSON.parse(text))}`, '');
          corpo = 'json=json_data';
        } catch (e) {
          lines.push(`data = ${pyStr(text)}`, '');
          corpo = 'data=data';
        }
      } else if (ct.includes('application/x-www-form-urlencoded')) {
        const form = {};
        for (const [k, v] of new URLSearchParams(text)) form[k] = v;
        lines.push(`data = ${pyDict(form)}`, '');
        corpo = 'data=data';
      } else if (ct.includes('multipart/form-data')) {
        lines.push("# multipart/form-data: ajuste 'files' conforme necessário");
        const files = {};
        for (const p of req.postData.params || []) files[p.name] = p.value == null ? '' : p.value;
        lines.push(`files = ${Object.keys(files).length ? pyDict(files) : '{}'}`, '');
        corpo = 'files=files';
      } else if (text) {
        lines.push(`data = ${pyStr(text)}`, '');
        corpo = 'data=data';
      }
    }

    const args = [`\n    ${pyStr(req.url)}`];
    if (Object.keys(headers).length) args.push('\n    headers=headers');
    if (Object.keys(cookies).length) args.push('\n    cookies=cookies');
    if (corpo) args.push(`\n    ${corpo}`);
    const metodo = String(req.method).toLowerCase();
    if (['get', 'post', 'put', 'patch', 'delete', 'head', 'options'].includes(metodo)) {
      lines.push(`response = requests.${metodo}(${args.join(',')},\n)`);
    } else {
      lines.push(`response = requests.request(${pyStr(req.method)},${args.join(',')},\n)`);
    }
    lines.push('', 'print(response.status_code)', 'print(response.text)');
    return lines.join('\n');
  }

  // ─── JavaScript (fetch) ─────────────────────────────────────────────────────

  const jsStr = (s) => JSON.stringify(String(s));

  function jsObj(obj, indent = 2) {
    const inner = ' '.repeat(indent + 2);
    const pad = ' '.repeat(indent);
    const entries = Object.entries(obj);
    if (!entries.length) return '{}';
    return `{\n${entries.map(([k, v]) => `${inner}${JSON.stringify(k)}: ${jsStr(v)}`).join(',\n')},\n${pad}}`;
  }

  function harToFetch(entry) {
    const req = entry.request;
    const lines = [];
    // O navegador não deixa o fetch mandar o header Cookie: ele vai pelos cookies do próprio navegador.
    const { headers } = separarCookies(req);
    const ct = tipoDoCorpo(headers);
    const opcoes = [];
    if (req.method !== 'GET') opcoes.push(`  method: ${jsStr(req.method)}`);
    if (Object.keys(headers).length) {
      lines.push(`const headers = ${jsObj(headers)};`, '');
      opcoes.push('  headers');
    }
    if (req.postData && req.postData.text) {
      const text = req.postData.text;
      let feito = false;
      if (ct.includes('json')) {
        try {
          lines.push(`const body = JSON.stringify(${JSON.stringify(JSON.parse(text), null, 2)});`, '');
          feito = true;
        } catch (e) {
          /* corpo não é JSON válido: vai como texto */
        }
      }
      if (!feito) lines.push(`const body = ${jsStr(text)};`, '');
      opcoes.push('  body');
    }
    const opts = opcoes.length ? `, {\n${opcoes.join(',\n')},\n}` : '';
    lines.push(`const response = await fetch(${jsStr(req.url)}${opts});`, '');
    lines.push('const text = await response.text();');
    lines.push('let data = text;');
    lines.push('try { data = JSON.parse(text); } catch (e) { /* não é JSON */ }');
    lines.push('console.log(response.status, data);');
    return lines.join('\n');
  }

  // ─── cURL ───────────────────────────────────────────────────────────────────

  function shStr(s) {
    const v = String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/`/g, '\\`').replace(/\$/g, '\\$');
    return `"${v}"`;
  }

  function harToCurl(entry) {
    const req = entry.request;
    const { headers, cookie } = separarCookies(req);
    const partes = [`curl -X ${req.method}`];
    for (const [k, v] of Object.entries(headers)) partes.push(`  -H ${shStr(`${k}: ${v}`)}`);
    if (cookie) partes.push(`  -b ${shStr(cookie)}`);
    if (req.postData && req.postData.text) partes.push(`  --data-raw ${shStr(req.postData.text)}`);
    partes.push(`  ${shStr(req.url)}`);
    return partes.join(' \\\n');
  }

  // ─── PHP ────────────────────────────────────────────────────────────────────

  const phpStr = (s) => `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

  function harToPhp(entry) {
    const req = entry.request;
    const { headers, cookie } = separarCookies(req);
    const lines = ['<?php', '', '$ch = curl_init();', ''];
    lines.push(`curl_setopt($ch, CURLOPT_URL, ${phpStr(req.url)});`);
    lines.push('curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);');
    lines.push(`curl_setopt($ch, CURLOPT_CUSTOMREQUEST, ${phpStr(req.method)});`);
    if (Object.keys(headers).length) {
      const itens = Object.entries(headers).map(([k, v]) => `    ${phpStr(`${k}: ${v}`)}`).join(',\n');
      lines.push(`curl_setopt($ch, CURLOPT_HTTPHEADER, [\n${itens},\n]);`);
    }
    if (cookie) lines.push(`curl_setopt($ch, CURLOPT_COOKIE, ${phpStr(cookie)});`);
    if (req.postData && req.postData.text) lines.push(`curl_setopt($ch, CURLOPT_POSTFIELDS, ${phpStr(req.postData.text)});`);
    lines.push('', '$response = curl_exec($ch);', '$status = curl_getinfo($ch, CURLINFO_HTTP_CODE);', 'curl_close($ch);', '');
    lines.push('echo $status . "\\n" . $response;');
    return lines.join('\n');
  }

  // ─── Go ─────────────────────────────────────────────────────────────────────

  const goStr = (s) => JSON.stringify(String(s));

  function harToGo(entry) {
    const req = entry.request;
    const temCorpo = !!(req.postData && req.postData.text);
    const { headers, cookie } = separarCookies(req);
    const imports = ['"fmt"', '"io"', '"net/http"'];
    if (temCorpo) imports.splice(2, 0, '"strings"');
    const lines = ['package main', '', 'import (', ...imports.map((i) => `\t${i}`), ')', '', 'func main() {'];
    if (temCorpo) {
      lines.push(`\tbody := strings.NewReader(${goStr(req.postData.text)})`);
      lines.push(`\treq, _ := http.NewRequest(${goStr(req.method)}, ${goStr(req.url)}, body)`);
    } else {
      lines.push(`\treq, _ := http.NewRequest(${goStr(req.method)}, ${goStr(req.url)}, nil)`);
    }
    for (const [k, v] of Object.entries(headers)) lines.push(`\treq.Header.Set(${goStr(k)}, ${goStr(v)})`);
    if (cookie) lines.push(`\treq.Header.Set("Cookie", ${goStr(cookie)})`);
    lines.push(
      '', '\tclient := &http.Client{}', '\tresp, err := client.Do(req)', '\tif err != nil {', '\t\tpanic(err)', '\t}',
      '\tdefer resp.Body.Close()', '', '\trespBody, _ := io.ReadAll(resp.Body)', '\tfmt.Println(resp.Status)',
      '\tfmt.Println(string(respBody))', '}',
    );
    return lines.join('\n');
  }

  // ─── Realce de sintaxe ──────────────────────────────────────────────────────
  // Devolve HTML com tudo escapado. As strings viram marcadores antes das regras de código, para nenhuma regra casar
  // dentro de um atributo de <span> já inserido.

  function makeHighlighter(prefixoComentario, aspas, regras) {
    const strRe = aspas === '"' ? /"((?:[^"\\]|\\.)*)"/g : aspas === "'" ? /'((?:[^'\\]|\\.)*)'/g : null;
    const escape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    return function (code) {
      return code.split('\n').map((line) => {
        let codigo = line;
        let comentario = '';
        if (prefixoComentario) {
          // O primeiro prefixo fora de aspas (o request2code só olhava o primeiro, mesmo dentro de uma string).
          for (let i = line.indexOf(prefixoComentario); i >= 0; i = line.indexOf(prefixoComentario, i + 1)) {
            const antes = line.slice(0, i);
            if ((antes.match(/'/g) || []).length % 2 === 0 && (antes.match(/"/g) || []).length % 2 === 0) {
              codigo = antes;
              comentario = line.slice(i);
              break;
            }
          }
        }
        const strings = [];
        const tokens = strRe ? codigo.replace(strRe, (m) => { strings.push(escape(m)); return `\x00S${strings.length - 1}S\x00`; }) : codigo;
        let html = escape(tokens);
        for (const [re, troca] of regras) html = html.replace(re, troca);
        html = html.replace(/\x00S(\d+)S\x00/g, (_, i) => `<span class="str">${strings[+i]}</span>`);
        if (comentario) html += `<span class="cm">${escape(comentario)}</span>`;
        return html;
      }).join('\n');
    };
  }

  const highlightPython = makeHighlighter('#', "'", [
    [/\b(import|True|False|None)\b/g, '<span class="kw">$1</span>'],
    [/\b(requests\.\w+)/g, '<span class="fn">$1</span>'],
    [/\b(\d+(?:\.\d+)?)\b/g, '<span class="num">$1</span>'],
    [/^(\s*)(\w+)(\s*=)/gm, '$1<span class="var">$2</span>$3'],
  ]);
  const highlightJS = makeHighlighter('//', '"', [
    [/\b(await|async|function|return|new|true|false|null|undefined|try|catch|let)\b/g, '<span class="kw">$1</span>'],
    [/\b(fetch|JSON\.stringify|JSON\.parse|console\.log)\b/g, '<span class="fn">$1</span>'],
    [/\b(\d+(?:\.\d+)?)\b/g, '<span class="num">$1</span>'],
    [/^(\s*)(const)\s+(\w+)/gm, '$1<span class="kw">$2</span> <span class="var">$3</span>'],
  ]);
  const highlightCurl = makeHighlighter(null, '"', [
    [/^(curl)\b/gm, '<span class="fn">$1</span>'],
    [/ (--?[\w-]+)/g, ' <span class="kw">$1</span>'],
  ]);
  const highlightPhp = makeHighlighter('//', "'", [
    [/\b(echo|true|false|null|return)\b/g, '<span class="kw">$1</span>'],
    [/\b(curl_init|curl_setopt|curl_exec|curl_getinfo|curl_close)\b/g, '<span class="fn">$1</span>'],
    [/\b(CURLOPT_\w+|CURLINFO_\w+)\b/g, '<span class="kw">$1</span>'],
    [/(\$\w+)/g, '<span class="var">$1</span>'],
    [/\b(\d+(?:\.\d+)?)\b/g, '<span class="num">$1</span>'],
  ]);
  const highlightGo = makeHighlighter('//', '"', [
    [/\b(package|import|func|if|defer|var|const|return|nil)\b/g, '<span class="kw">$1</span>'],
    [/\b(http\.\w+|io\.\w+|fmt\.\w+|strings\.\w+)\b/g, '<span class="fn">$1</span>'],
    [/\b(\d+(?:\.\d+)?)\b/g, '<span class="num">$1</span>'],
    [/^(\t*)(\w+)(\s*:=)/gm, '$1<span class="var">$2</span>$3'],
  ]);

  const converters = {
    python: { label: 'Python', convert: harToPython, highlight: highlightPython },
    js_fetch: { label: 'JS (fetch)', convert: harToFetch, highlight: highlightJS },
    curl: { label: 'cURL', convert: harToCurl, highlight: highlightCurl },
    php: { label: 'PHP', convert: harToPhp, highlight: highlightPhp },
    go: { label: 'Go', convert: harToGo, highlight: highlightGo },
  };

  // ─── Tipo de recurso (filtro do painel) ─────────────────────────────────────

  const TIPOS_WEBREQUEST = {
    xmlhttprequest: 'xhr', script: 'js', stylesheet: 'css', image: 'img', imageset: 'img',
    main_frame: 'doc', sub_frame: 'doc',
  };

  /** xhr, js, css, img, doc ou other: pelo `_resourceType` do HAR, pelo tipo do webRequest ou pelo MIME. */
  function getResourceType(entry, tipoWebRequest) {
    if (tipoWebRequest) return TIPOS_WEBREQUEST[tipoWebRequest] || 'other';
    const rt = entry && entry._resourceType;
    if (rt) {
      if (rt === 'xhr' || rt === 'fetch') return 'xhr';
      if (rt === 'script') return 'js';
      if (rt === 'stylesheet') return 'css';
      if (rt === 'image') return 'img';
      if (rt === 'document') return 'doc';
      return 'other';
    }
    const mime = String((entry && entry.response && entry.response.content && entry.response.content.mimeType) || '').toLowerCase();
    if (mime.includes('text/html') || mime.includes('application/xhtml')) return 'doc';
    if (mime.includes('javascript') || mime.includes('ecmascript')) return 'js';
    if (mime.includes('text/css')) return 'css';
    if (mime.startsWith('image/')) return 'img';
    if (mime.includes('json') || mime.includes('xml')) return 'xhr';
    return 'other';
  }

  const api = {
    headersUteis, pyStr, pyDict, jsonToPy, harToPython, jsStr, jsObj, harToFetch, shStr, harToCurl, phpStr, harToPhp,
    goStr, harToGo, makeHighlighter, highlightPython, highlightJS, highlightCurl, highlightPhp, highlightGo, converters,
    getResourceType,
  };
  root.FRRConverters = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
