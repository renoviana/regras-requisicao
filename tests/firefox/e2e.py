"""
Teste no Firefox real (fora do `npm test`): instala a extensão como temporária e confere o que só o Firefox faz.
Precisa do Firefox instalado e do Selenium (`pip install selenium`); o Selenium Manager baixa o geckodriver.

Uso: python tests/firefox/e2e.py   (FIREFOX=caminho\\firefox.exe para outro executável; VER=1 mostra a janela)

127.0.0.1 faz o papel do site e localhost o de "terceiro" (o mesmo servidor, outro host).
"""
import http.server
import json
import os
import sys
import threading
import time

from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service

RAIZ = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
FIREFOX = os.environ.get('FIREFOX') or next(
    (p for p in [r'C:\Program Files\Mozilla Firefox\firefox.exe', '/usr/bin/firefox', '/Applications/Firefox.app/Contents/MacOS/firefox']
     if os.path.exists(p)), None)

LISTA = """! Title: Lista de teste
||localhost^$script,third-party
@@/permitido.js
/pixel.gif?id=
##.anuncio
###banner-topo
127.0.0.1##.so-no-site
127.0.0.1#@#.permitido-aqui
##.permitido-aqui
"""

PAGINA = """<!doctype html><html><head>
<script src="http://localhost:{p}/ads/banner.js"></script>
<script src="http://localhost:{p}/permitido.js"></script>
</head><body>
<h1>site</h1>
<img id="px" src="/pixel.gif?id=1" onload="window.__px='carregou'" onerror="window.__px='bloqueado'">
<div class="anuncio" id="a1">anúncio</div>
<div id="banner-topo">banner</div>
<div class="so-no-site">só no site</div>
<div class="permitido-aqui">permitido</div>
<div class="normal">normal</div>
<script>setTimeout(() => {{ const d = document.createElement('div'); d.className = 'anuncio'; d.id = 'tardio'; document.body.append(d); }}, 300);</script>
</body></html>"""

GIF = bytes.fromhex('47494638396101000100800000000000ffffff21f90401000000002c00000000010001000002024401003b')


class H(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def responder(self, tipo, corpo):
        self.send_response(200)
        self.send_header('content-type', tipo)
        self.send_header('cache-control', 'no-store')
        self.end_headers()
        self.wfile.write(corpo if isinstance(corpo, bytes) else corpo.encode('utf-8'))

    def do_GET(self):
        p = self.server.server_address[1]
        if self.path.startswith('/lista.txt'):
            return self.responder('text/plain; charset=utf-8', LISTA)
        if self.path.startswith('/pagina'):
            return self.responder('text/html; charset=utf-8', PAGINA.format(p=p))
        if self.path.startswith('/ads/banner.js'):
            return self.responder('text/javascript', 'window.__ads = 1;')
        if self.path.startswith('/permitido.js'):
            return self.responder('text/javascript', 'window.__permitido = 1;')
        if self.path.startswith('/pixel.gif'):
            return self.responder('image/gif', GIF)
        self.send_response(404)
        self.end_headers()


resultados = []


def confere(nome, ok, detalhe=''):
    resultados.append(bool(ok))
    print(('ok    ' if ok else 'FALHOU') + ' ' + nome + (' — ' + str(detalhe) if detalhe else ''))


def main():
    if not FIREFOX:
        print('Firefox não encontrado (defina FIREFOX=...)')
        return 1
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), H)
    porta = srv.server_address[1]
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    SITE = 'http://127.0.0.1:%d' % porta

    o = Options()
    o.binary_location = FIREFOX
    if not os.environ.get('VER'):
        o.add_argument('-headless')
    d = webdriver.Firefox(options=o, service=Service(service_args=['--allow-system-access']))
    try:
        eid = d.install_addon(RAIZ, temporary=True)
        time.sleep(1.5)
        with d.context(d.CONTEXT_CHROME):
            base = d.execute_script("return WebExtensionPolicy.getByID(arguments[0]).getURL('')", eid)
        opcoes = base + 'src/options/options.html'
        d.get(opcoes)
        aba_opcoes = d.current_window_handle
        time.sleep(0.8)

        def ext(codigo, *args):
            """Roda na página de opções (com browser.*) e devolve o resultado da Promise."""
            d.switch_to.window(aba_opcoes)
            return d.execute_async_script(
                'const done = arguments[arguments.length - 1];'
                '(async (...a) => {' + codigo + '})(...Array.from(arguments).slice(0, -1)).then(done, (e) => done({erro: String(e)}));', *args)

        def configurar(**mudar):
            ext("""const {bloqueador} = await browser.storage.local.get('bloqueador');
                   await browser.storage.local.set({bloqueador: Object.assign({}, bloqueador || FRRListas.configInicial(), a[0])});""", mudar)

        def esperar_compilacao(desde):
            for _ in range(50):
                e = ext("return (await browser.storage.local.get('bloqueadorEstado')).bloqueadorEstado || {};")
                if (e.get('compiladoEm') or 0) > desde and (e.get('listas', {}).get('teste') or {}).get('atualizadaEm'):
                    return e
                time.sleep(0.2)
            return e

        inicial = ext("return (await browser.storage.local.get('bloqueador')).bloqueador || null;")
        confere('instalação nova: bloqueador sem configuração (desligado)', inicial is None)

        agora = int(time.time() * 1000)
        configurar(ligado=True, listas=[{'id': 'teste', 'nome': 'Teste', 'url': SITE + '/lista.txt', 'ativa': True, 'propria': True}],
                   meusFiltros='', sitesLiberados=[])
        est = esperar_compilacao(agora)
        lt = est.get('listas', {}).get('teste', {})
        confere('lista baixada e compilada', lt.get('usados') == 8 and lt.get('titulo') == 'Lista de teste', json.dumps(lt)[:200])

        d.switch_to.new_window('tab')
        aba_site = d.current_window_handle
        d.get(SITE + '/pagina')
        time.sleep(1.2)
        r = d.execute_script("return {ads: window.__ads || null, permitido: window.__permitido || null, px: window.__px || null};")
        confere('script de terceiro bloqueado', r['ads'] is None, r)
        confere('exceção @@ deixa passar', r['permitido'] == 1, r)
        confere('filtro por caminho bloqueia a imagem', r['px'] == 'bloqueado', r)

        n = ext("""const t = (await browser.tabs.query({})).find((x) => x.url.startsWith(a[0] + '/pagina'));
                   return browser.runtime.sendMessage({type: 'frr-bloqueador', acao: 'aba', tabId: t.id, url: t.url});""", SITE)
        confere('contador da aba', n.get('bloqueados') == 2 and n.get('ligado') is True and n.get('liberado') is False, n)

        # ---- ocultar elementos ----
        d.switch_to.window(aba_site)
        vis = d.execute_script("""const v = (s) => { const e = document.querySelector(s); return e ? getComputedStyle(e).display !== 'none' : null; };
            return {a1: v('#a1'), banner: v('#banner-topo'), site: v('.so-no-site'), permitido: v('.permitido-aqui'), normal: v('.normal'), tardio: v('#tardio')};""")
        confere('genérico por classe e por id escondidos', vis['a1'] is False and vis['banner'] is False, vis)
        confere('específico do site escondido', vis['site'] is False, vis)
        confere('exceção #@# do site mantém visível', vis['permitido'] is True, vis)
        confere('elemento comum continua visível', vis['normal'] is True, vis)
        confere('elemento que aparece depois também é escondido', vis['tardio'] is False, vis)

        # ---- site liberado ----
        configurar(sitesLiberados=['127.0.0.1'])
        time.sleep(0.5)
        d.switch_to.window(aba_site)
        d.get(SITE + '/pagina')
        time.sleep(1.2)
        r = d.execute_script("return {ads: window.__ads || null, a1: getComputedStyle(document.querySelector('#a1')).display};")
        confere('site liberado: nada bloqueado nem escondido', r['ads'] == 1 and r['a1'] != 'none', r)

        # ---- desligado ----
        configurar(sitesLiberados=[], ligado=False)
        time.sleep(0.8)
        d.switch_to.window(aba_site)
        d.get(SITE + '/pagina')
        time.sleep(1.2)
        r = d.execute_script("return {ads: window.__ads || null, a1: getComputedStyle(document.querySelector('#a1')).display};")
        confere('bloqueador desligado: nada bloqueado nem escondido', r['ads'] == 1 and r['a1'] != 'none', r)
    finally:
        d.quit()
        srv.shutdown()

    falhas = resultados.count(False)
    print('%d falha(s)' % falhas if falhas else 'OK')
    return 1 if falhas else 0


if __name__ == '__main__':
    sys.exit(main())
