// Erzeugt ein selbst signiertes Zertifikat für die https-Adresse im Heimnetz (ohne Zusatzprogramme).
// Browser können den Bildschirm nur auf sicheren Seiten wach halten; dafür reicht ein solches
// Zertifikat. Der Browser warnt, weil es keine offizielle Stelle ausgestellt hat – außer man
// installiert es auf dem Gerät (Seite /zertifikat). Damit iOS/iPadOS und Android das erlauben, ist es
// als eigene Stammstelle aufgebaut (CA, Schlüsselverwendung, „Serverauthentifizierung“). Damit es
// trotzdem für nichts anderes taugt, ist es per Namensbeschränkung auf localhost und die Adressen
// dieses PCs begrenzt: Selbst mit dem Schlüssel ließe sich damit keine fremde Seite vortäuschen.
// Schlüssel und Zertifikat liegen nur lokal in data/.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const len = n => n < 0x80 ? Buffer.from([n]) : n < 0x100 ? Buffer.from([0x81, n]) : Buffer.from([0x82, n >> 8, n & 0xff]);
const tlv = (tag, ...parts) => { const body = Buffer.concat(parts); return Buffer.concat([Buffer.from([tag]), len(body.length), body]); };
const seq = (...p) => tlv(0x30, ...p);
const oid = hex => tlv(0x06, Buffer.from(hex, 'hex'));
const int = buf => tlv(0x02, buf[0] & 0x80 ? Buffer.concat([Buffer.from([0]), buf]) : buf);
const utc = d => tlv(0x17, Buffer.from(d.toISOString().replace(/[-:T]/g, '').slice(2, 14) + 'Z'));
const name = cn => seq(tlv(0x31, seq(oid('550403'), tlv(0x0c, Buffer.from(cn, 'utf8')))));
const TRUE = tlv(0x01, Buffer.from([0xff]));
// Erweiterung: OID, ggf. „kritisch“, Wert als OCTET STRING
const ext = (o, value, critical = false) => seq(oid(o), ...(critical ? [TRUE] : []), tlv(0x04, value));
const ipBytes = ip => Buffer.from(ip.split('.').map(Number));

// Aufbau des Zertifikats; ändert er sich, wird ein vorhandenes neu erzeugt (siehe loadOrCreateCert)
const FORMAT = 3; // 3: Name ZIDEKICK statt „Zwift Routen-Navi“ (28.11.2026)

const algo = seq(oid('2a864886f70d01010b'), tlv(0x05)); // sha256WithRSAEncryption
const sanOf = (hosts, ips) => seq(
    ...hosts.map(h => tlv(0x82, Buffer.from(h, 'ascii'))),
    ...ips.map(ip => tlv(0x87, ipBytes(ip))),
);
// Adresse im Namen: In den Zertifikatseinstellungen des Handys lässt sich ein altes so erkennen
const cnOf = ips => `ZIDEKICK ${ips.find(ip => ip !== '127.0.0.1') || 'localhost'}`;
const serialNo = () => { const s = crypto.randomBytes(8); s[0] &= 0x7f; s[0] |= 0x01; return s; };
const toPem = der => `-----BEGIN CERTIFICATE-----\n${der.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n`;

function makeCert(hosts, ips) {
    const {publicKey, privateKey} = crypto.generateKeyPairSync('rsa', {modulusLength: 2048});
    const now = new Date();
    const until = new Date(now.getTime() + 397 * 86400000);
    const san = sanOf(hosts, ips);
    // Namensbeschränkung: nur diese Namen und Adressen (je Adresse mit Maske /32)
    const permitted = tlv(0xa0,
        ...hosts.map(h => seq(tlv(0x82, Buffer.from(h, 'ascii')))),
        ...ips.map(ip => seq(tlv(0x87, Buffer.concat([ipBytes(ip), Buffer.from([255, 255, 255, 255])])))),
    );
    const spki = publicKey.export({type: 'spki', format: 'der'});
    const extensions = tlv(0xa3, seq(
        ext('551d13', seq(TRUE), true),                         // basicConstraints: CA
        ext('551d0f', tlv(0x03, Buffer.from([0x02, 0xa4])), true), // keyUsage: digitalSignature, keyEncipherment, keyCertSign
        ext('551d25', seq(oid('2b06010505070301'))),           // extKeyUsage: serverAuth
        ext('551d0e', tlv(0x04, crypto.createHash('sha1').update(spki).digest())), // subjectKeyIdentifier
        ext('551d11', san),                                     // subjectAltName
        ext('551d1e', seq(permitted), true),                    // nameConstraints
    ));
    const cn = cnOf(ips);
    const tbs = seq(
        tlv(0xa0, int(Buffer.from([2]))), // Version 3
        int(serialNo()), algo, name(cn),
        seq(utc(new Date(now.getTime() - 86400000)), utc(until)),
        name(cn),
        spki,
        extensions,
    );
    const sig = crypto.sign('sha256', tbs, privateKey);
    const der = seq(tbs, algo, tlv(0x03, Buffer.from([0]), sig));
    return {cert: toPem(der), key: privateKey.export({type: 'pkcs8', format: 'pem'}), until: until.getTime(), ips, v: FORMAT};
}

// Prüf-Zertifikat: vom Navi-Zertifikat (ca) ausgestellt, für einen eigenen Port, an dem die Seiten
// prüfen, ob das Gerät dem Navi-Zertifikat vertraut. Eine weggeklickte Browserwarnung gilt nur für
// das Zertifikat, das dabei gezeigt wurde (Chrome merkt sie sich je Adresse und Zertifikat); an
// diesem Port gelingt die Anfrage deshalb nur, wenn das Navi-Zertifikat wirklich installiert ist.
// Wird bei jedem Start neu erzeugt. Liefert {cert (mit dem Navi-Zertifikat als Kette), key}.
export function makeProbeCert(ca) {
    return issueCert(ca, 'ZIDEKICK Prüfung');
}

// Vom Navi-Zertifikat (ca) ausgestelltes Zertifikat für die Seiten selbst. Chrome auf Android nimmt
// die Stammstelle nicht direkt als Zertifikat einer Seite an, auch wenn sie installiert ist (rotes X
// an der Adresse, 23.11.2026); ein davon ausgestelltes erkennt es an.
function issueCert(ca, subject) {
    const {publicKey, privateKey} = crypto.generateKeyPairSync('rsa', {modulusLength: 2048});
    const caSpki = new crypto.X509Certificate(ca.cert).publicKey.export({type: 'spki', format: 'der'});
    const spki = publicKey.export({type: 'spki', format: 'der'});
    const now = new Date(), until = new Date(Math.min(ca.until, now.getTime() + 397 * 86400000));
    const extensions = tlv(0xa3, seq(
        ext('551d13', seq(), true),                                // basicConstraints: kein CA
        ext('551d0f', tlv(0x03, Buffer.from([0x05, 0xa0])), true), // keyUsage: digitalSignature, keyEncipherment
        ext('551d25', seq(oid('2b06010505070301'))),              // extKeyUsage: serverAuth
        ext('551d23', seq(tlv(0x80, crypto.createHash('sha1').update(caSpki).digest()))), // authorityKeyIdentifier
        ext('551d11', sanOf(['localhost'], ['127.0.0.1', ...ca.ips])),
    ));
    const tbs = seq(
        tlv(0xa0, int(Buffer.from([2]))),
        int(serialNo()), algo, name(cnOf(['127.0.0.1', ...ca.ips])),
        seq(utc(new Date(now.getTime() - 86400000)), utc(until)),
        name(subject),
        spki,
        extensions,
    );
    const sig = crypto.sign('sha256', tbs, ca.key);
    const der = seq(tbs, algo, tlv(0x03, Buffer.from([0]), sig));
    return {cert: toPem(der) + ca.cert, key: privateKey.export({type: 'pkcs8', format: 'pem'})};
}

// Zertifikat als DER (zum Installieren auf Handy/Tablet)
export function certDer(pem) {
    return Buffer.from(pem.replace(/-----[^-]+-----|\s/g, ''), 'base64');
}

// Liefert das Navi-Zertifikat {cert, key, until, ips} samt dem davon ausgestellten Zertifikat für die
// Seiten (server: {cert mit Kette, key}). Das Navi-Zertifikat wird neu erzeugt, wenn noch keines da
// ist, es bald abläuft, die Adressen wechseln oder es noch im alten Aufbau ist; das ausgestellte,
// wenn es fehlt (so bleibt ein schon installiertes Navi-Zertifikat gültig).
export function loadOrCreateCert(dir, ips) {
    const file = path.join(dir, 'https.json');
    let ca = null;
    try {
        const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (saved.v === FORMAT && saved.until - Date.now() > 30 * 86400000 && ips.every(ip => saved.ips.includes(ip))) ca = saved;
    } catch { /* noch keines vorhanden */ }
    if (ca && ca.server) return ca;
    if (!ca) { ca = makeCert(['localhost'], ['127.0.0.1', ...ips]); ca.ips = ips; }
    // Gespeichert, damit eine im Browser weggeklickte Warnung über Neustarts hinweg gilt
    ca.server = issueCert(ca, 'ZIDEKICK');
    fs.mkdirSync(dir, {recursive: true});
    fs.writeFileSync(file, JSON.stringify(ca));
    return ca;
}
