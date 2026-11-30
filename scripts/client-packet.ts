// Builds the monthly client statements packet (PDF) for one client from the latest APPROVED month, the same file as
// Client Communications > "Download the PDF only". Run by firm staff on the machine that holds the database:
//   node scripts/client-packet.ts --list
//   node scripts/client-packet.ts --tenant "Client name or id" [--out ./out] [--advisor "Name"]
// Reads DB_PATH, PUBLIC_URL and FIRM_LOGO_PATH from the environment like the server does. Prints a readiness report as JSON
// and, when the client has an approved month, writes the PDF. It never emails anything and never builds from unapproved months.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig } from '../src/server/config.ts';
import { Db } from '../src/server/db.ts';
import { gather, packetName } from '../src/server/comms.ts';
import { packetPdf } from '../src/server/packet.ts';

const args = process.argv.slice(2); const flag = (n: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] ?? '' : undefined; };
const cfg = loadConfig(); const db = new Db(cfg.dbPath);

if (args.includes('--list')) {
  const rows = db.all('SELECT id, name, is_synthetic FROM tenants ORDER BY name').map((t) => { const g = gather(db, t.id as string, { advisorName: '', publicUrl: cfg.publicUrl });
    return { id: t.id, client: t.name, synthetic: !!t.is_synthetic, latestApprovedMonth: g.ready ? g.period : null, ready: g.ready, reason: g.ready ? undefined : g.reason }; });
  console.log(JSON.stringify(rows, null, 2)); process.exit(0);
}

const want = flag('tenant'); if (!want) { console.error('Give --tenant "<client name or id>", or --list to see clients.'); process.exit(64); }
const hits = db.all('SELECT id, name FROM tenants WHERE id = ? OR lower(name) = lower(?)', want, want); const part = hits.length ? hits : db.all("SELECT id, name FROM tenants WHERE lower(name) LIKE '%' || lower(?) || '%'", want);
if (part.length !== 1) { console.error(part.length ? `More than one client matches: ${part.map((t) => t.name).join('; ')}. Use the id.` : `No client matches "${want}".`); process.exit(64); }
const tenantId = part[0].id as string; const advisor = flag('advisor') ?? ''; // printed on the cover as "Presented by"; the firm name is used when blank
const g = gather(db, tenantId, { advisorName: advisor, publicUrl: cfg.publicUrl });
if (!g.ready) { console.log(JSON.stringify({ client: part[0].name, built: false, reason: g.reason }, null, 2)); process.exit(2); }

const read = (p: string) => (existsSync(p) ? readFileSync(p) : null); const logoOk = existsSync(cfg.firmLogoPath), coverOk = existsSync(cfg.coverBackgroundPath); const pdf = packetPdf(g, advisor, { logo: read(cfg.firmLogoPath), cover: read(cfg.coverBackgroundPath) });
const dir = flag('out') ?? './out'; mkdirSync(dir, { recursive: true }); const file = join(dir, packetName(g)); writeFileSync(file, pdf);
db.audit(tenantId, null, 'comms.packet_generated', 'period', g.period, { via: 'command line' });
console.log(JSON.stringify({ client: g.clientName, built: true, file, period: g.period, basis: g.basis, synthetic: g.synthetic, scorecardPublished: g.scorecardPublished,
  budgetFinalized: !!g.budget?.bva, logoFound: logoOk, coverBackgroundFound: coverOk, notices: g.notices, bytes: pdf.length }, null, 2));
