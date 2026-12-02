/* Listas de filtros que vêm com o bloqueador (só Firefox). As marcadas `ativa` ficam ligadas na primeira vez. */
(function (root) {
  'use strict';

  const LISTAS_PADRAO = [
    { id: 'easylist', nome: 'EasyList', ativa: true, url: 'https://easylist.to/easylist/easylist.txt' },
    { id: 'easyprivacy', nome: 'EasyPrivacy', ativa: true, url: 'https://easylist.to/easylist/easyprivacy.txt' },
    { id: 'ublock-filters', nome: 'uBlock filters', ativa: true, url: 'https://ublockorigin.github.io/uAssets/filters/filters.txt' },
    {
      id: 'peter-lowe', nome: 'Peter Lowe’s Ad and tracking server list', ativa: true,
      url: 'https://pgl.yoyo.org/adservers/serverlist.php?hostformat=hosts&showintro=1&mimetype=plaintext',
    },
    { id: 'ublock-privacy', nome: 'uBlock filters – Privacy', ativa: false, url: 'https://ublockorigin.github.io/uAssets/filters/privacy.txt' },
    { id: 'easylist-portuguese', nome: 'EasyList Portuguese', ativa: false, url: 'https://easylist-downloads.adblockplus.org/easylistportuguese.txt' },
  ];

  /** Configuração inicial do bloqueador: desligado (uma atualização da extensão não muda o comportamento sozinha). */
  function configInicial() {
    return {
      ligado: false,
      listas: LISTAS_PADRAO.map((l) => ({ id: l.id, nome: l.nome, url: l.url, ativa: l.ativa, propria: false })),
      meusFiltros: '',
      sitesLiberados: [],
    };
  }

  const api = { LISTAS_PADRAO, configInicial };
  root.FRRListas = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
