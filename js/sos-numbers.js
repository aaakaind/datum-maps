// DATUM · emergency telephone numbers by country (ISO 3166 alpha-3), shown on the SOS tab.
// Checked 2026-12-26 against government or regulator pages (one source listed per country).
// Countries not listed fall back to 112, which most mobile networks route to local services;
// `note` marks where that is not true. Re-check VNM in January 2027 (113/114/115 merging into 113).
(function (root) {
'use strict';
const ALL = 'All emergencies';
const EU = 'AUT BEL BGR HRV CYP CZE DNK EST FIN FRA DEU GRC HUN IRL ITA LVA LTU LUX MLT NLD POL PRT ROU SVK SVN ESP SWE ISL'.split(' ');
const T = {
  LIE: { n: [['112', ALL], ['117', 'Police'], ['118', 'Fire'], ['144', 'Ambulance']], src: 'https://www.landespolizei.li/en/emergency-numbers' },
  USA: { n: [['911', ALL]], src: 'https://www.fcc.gov/general/9-1-1-and-e9-1-1-services' },
  CAN: { n: [['911', ALL]], src: 'https://crtc.gc.ca/eng/publications/reports/rp130705.htm' },
  MEX: { n: [['911', ALL]], src: 'https://www.gob.mx/911/articulos/numero-unico-de-emergencias-9-1-1' },
  GBR: { n: [['999', ALL], ['112', 'Also works']], src: 'https://www.ofcom.org.uk/siteassets/resources/documents/phones-telecoms-and-internet/advice/3-digit.pdf' },
  AUS: { n: [['000', ALL], ['112', 'From mobiles']], src: 'https://www.infrastructure.gov.au/media-communications/phone/triple-zero' },
  NZL: { n: [['111', ALL], ['112', 'From mobiles, reaches 111']], src: 'https://www.police.govt.nz/faq/is-it-true-that-you-can-use-112-on-your-mobile-for-certain-emergencies' },
  JPN: { n: [['119', 'Ambulance and fire'], ['110', 'Police']], src: 'https://www.mlit.go.jp/kankocho/content/810002943.pdf' },
  KOR: { n: [['119', 'Ambulance and fire'], ['112', 'Police']], src: 'https://english.visitkorea.or.kr/svc/contents/infoHtmlView.do?vcontsId=140042', note: '112 is the police here' },
  CHN: { n: [['120', 'Ambulance'], ['110', 'Police'], ['119', 'Fire']], src: 'https://english.www.gov.cn/services/2014/09/02/content_281474985233720.htm' },
  IND: { n: [['112', ALL], ['108', 'Ambulance'], ['100', 'Police'], ['101', 'Fire']], src: 'https://112.gov.in/about' },
  BRA: { n: [['192', 'Ambulance (SAMU)'], ['190', 'Police'], ['193', 'Fire']], src: 'https://www.gov.br/anatel/pt-br/regulado/numeracao/codigos-nacionais/servicos-de-utilidade-publica-e-de-emergencia', note: '112 is not an official number here' },
  CHE: { n: [['144', 'Ambulance'], ['117', 'Police'], ['118', 'Fire'], ['112', 'Reaches the police']], src: 'https://www.ch.ch/en/safety-and-justice/emergencies-and-danger/' },
  NOR: { n: [['113', 'Ambulance'], ['112', 'Police'], ['110', 'Fire']], src: 'https://www.politiet.no/kontakt-politiet/nod-sms', note: '112 is the police here' },
  RUS: { n: [['112', ALL], ['103', 'Ambulance'], ['102', 'Police'], ['101', 'Fire']], src: 'https://mchs.gov.ru/deyatelnost/press-centr/novosti/1431843' },
  TUR: { n: [['112', ALL]], src: 'https://www.112.gov.tr/tum-acil-numaralar-112de-toplandi-merkezicerik' },
  UKR: { n: [['112', ALL], ['103', 'Ambulance'], ['102', 'Police'], ['101', 'Fire and rescue']], src: 'https://mvs.gov.ua/news/sluzba-112-mvs-ekstrenu-dopomogu-mozna-viklikati-navit-bez-mobilnogo-zviazku' },
  ISR: { n: [['101', 'Ambulance (MDA)'], ['100', 'Police'], ['102', 'Fire']], src: 'https://www.gov.il/en/pages/emergency_inforamation' },
  SGP: { n: [['995', 'Ambulance and fire'], ['999', 'Police']], src: 'https://www.scdf.gov.sg/home/about-us/information-on-ems' },
  ZAF: { n: [['10177', 'Ambulance'], ['10111', 'Police'], ['112', 'From mobiles (some networks)']], src: 'https://www.westerncape.gov.za/medical-emergency-transport-and-rescue' },
  IDN: { n: [['112', ALL], ['119', 'Ambulance'], ['110', 'Police'], ['113', 'Fire']], src: 'https://layanan112.komdigi.go.id/tentang' },
  PAK: { n: [['1122', 'Rescue and ambulance'], ['15', 'Police'], ['16', 'Fire']], src: 'https://www.salampakistan.gov.pk/planning/getting-around', note: '1122 covers Punjab, Sindh and Khyber Pakhtunkhwa' },
  NGA: { n: [['112', ALL]], src: 'https://ncc.gov.ng/node/3132' },
  BGD: { n: [['999', ALL]], src: 'https://www.999.gov.bd/' },
  PHL: { n: [['911', ALL]], src: 'https://e911.gov.ph/emergency-hotline-numbers/' },
  EGY: { n: [['123', 'Ambulance'], ['122', 'Police'], ['180', 'Fire']], src: 'https://moi.gov.eg/home/EmergancyNumber', note: '112 is not a national number here' },
  VNM: { n: [['115', 'Ambulance'], ['113', 'Police'], ['114', 'Fire and rescue'], ['112', 'Disasters and incidents']], src: 'https://xaydungchinhsach.chinhphu.vn/tong-dai-so-112-tiep-nhan-24-7-cac-thong-tin-ve-su-co-thien-tai-tham-hoa-119250902150528929.htm' },
  IRN: { n: [['115', 'Ambulance'], ['110', 'Police'], ['125', 'Fire']], src: 'https://en.tehran.ir/temp-parent/Emergency-phone-numbers' },
  THA: { n: [['1669', 'Ambulance'], ['191', 'Police'], ['199', 'Fire'], ['1155', 'Tourist police']], src: 'https://www.thailand.go.th/useful-information-detail/useful-hotlines-for-tourist-assistance-during-songkran-in-thailand' },
  TZA: { n: [['115', 'Ambulance'], ['112', 'Police'], ['114', 'Fire']], src: 'https://polisi.go.tz/mawasiliano-ya-viongozi/', note: '112 is the police here' },
  KEN: { n: [['999', ALL], ['112', ALL], ['114', 'Fire and ambulance']], src: 'http://www.ca.go.ke/sites/default/files/2026-04/Numbering%20Plan%20Kenya%20April%202026.pdf' },
  MMR: { n: [['192', 'Ambulance'], ['199', 'Police'], ['191', 'Fire']], src: 'https://www.ptd.gov.mm/', note: '112 does not work here yet' },
  COL: { n: [['123', ALL]], src: 'https://www.policia.gov.co/noticia/policia-nacional-sensibiliza-comunidad-sobre-uso-las-lineas-emergencia-123-155' },
  UGA: { n: [['999', ALL], ['112', ALL]], src: 'https://upf.go.ug/faq/' },
  ARG: { n: [['911', 'Police and emergencies'], ['107', 'Ambulance (SAME)'], ['100', 'Fire']], src: 'https://www.argentina.gob.ar/tema/emergencias', note: 'Numbers vary by province' },
  SAU: { n: [['911', 'All emergencies (main regions)'], ['997', 'Ambulance'], ['999', 'Police'], ['998', 'Civil defence and fire']], src: 'https://my.gov.sa/en/content/93' },
  ARE: { n: [['998', 'Ambulance'], ['999', 'Police'], ['997', 'Fire (civil defence)']], src: 'https://u.ae/en/information-and-services/justice-safety-and-the-law/Safety/handling-emergencies' },
  MYS: { n: [['999', ALL]], src: 'https://999.gov.my/mers-999/apa-itu-mers-999/' },
  PER: { n: [['106', 'Ambulance (SAMU)'], ['105', 'Police'], ['116', 'Fire']], src: 'https://www.gob.pe/institucion/pnp/contacto-y-numeros-de-emergencias' },
  CHL: { n: [['131', 'Ambulance'], ['133', 'Police (Carabineros)'], ['132', 'Fire']], src: 'https://www.gob.cl/noticias/consejos-para-enfrentar-emergencia-climatica/' },
  ETH: { n: [['907', 'Ambulance'], ['991', 'Police']], src: 'https://www.sep.gov.et/mr_contact.php', note: 'Fire number varies by town' },
};
for (const c of EU) T[c] = { n: [['112', ALL]], src: c === 'ISL' ? 'https://www.112.is/en' : 'https://digital-strategy.ec.europa.eu/en/policies/112' };
/** Numbers for a country, or null when it is not listed (the app then shows 112 with a caution). */
function lookup(a3) { return T[a3] || null; }
const api = { lookup, checked: '2026-12-26', table: T };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else (root.DATUM = root.DATUM || {}).sos = api;
})(typeof self !== 'undefined' ? self : globalThis);
