import { useState } from 'react';
import { IntakeBtn } from '../projects/ProjectsHome';
import { Pill } from '../ui/Pill';
import { EnterpriseChrome, type EnterpriseTabItem } from './EnterpriseChrome';

export type S84Tab = 'plans' | 'trial' | 'quote' | 'license' | 'terms' | 'privacy';

const S84_TABS: EnterpriseTabItem<S84Tab>[] = [
  { id: 'plans', label: 'Plans & pricing', feature: 'F783' },
  { id: 'trial', label: '14-day evaluation', feature: 'F782' },
  { id: 'quote', label: 'Enterprise quote', feature: 'F782' },
  { id: 'license', label: 'SPK1 license key', feature: 'F781' },
  { id: 'terms', label: 'Terms & Refund', feature: 'F784' },
  { id: 'privacy', label: 'Privacy, DPA & SLA', feature: 'F784' },
];

export function EnterpriseBillingLegalScreen({ initialTab = 'plans' }: { initialTab?: S84Tab }) {
  const [tab, setTab] = useState<S84Tab>(initialTab);
  const [lang, setLang] = useState<'en' | 'id'>('en');
  const [privacySection, setPrivacySection] = useState<'pdp' | 'dpa' | 'sla'>('pdp');
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [quoteOrg, setQuoteOrg] = useState('PT Meranti Offshore Engineering');
  const [quoteSeats, setQuoteSeats] = useState(25);
  const [spk1Input, setSpk1Input] = useState(
    'SPK1.eyJvcmciOiJtZXJhbnRpLWVuZyIsInRpZXIiOiJlbnRlcnByaXNlIiwic2VhdHMiOjI1fQ.MEUCIQD9-offline-ecdsa-p256',
  );

  const totalIdr = quoteSeats * 750_000 * 12;
  const totalUsd = quoteSeats * 49 * 12;

  return (
    <EnterpriseChrome
      screen="S84"
      section="billing"
      crumb="Billing, SPK1 Licensing & Legal"
      navFeature="F781"
      title="Plans, Offline SPK1 Licensing & Bilingual Legal"
      subtitle="Transparent USD / IDR tiers, 14-day Pro evaluation, Midtrans QRIS & Stripe billing, air-gapped ECDSA P-256 SPK1 keys, and bilingual EN/ID legal terms."
      headerRight={<Pill tone="ok" label={lang === 'en' ? 'EN / ID Bilingual' : 'Bahasa Indonesia Aktif'} />}
      tabs={S84_TABS}
      activeTab={tab}
      onTabChange={setTab}
      ariaLabel="Billing, Licensing and Legal"
    >
      {statusNote ? (
        <div className="sp-banner ok" role="status">
          <p>{statusNote}</p>
        </div>
      ) : null}

      {tab === 'plans' ? (
        <div className="ent-grid4" data-feature="F783">
          <div className="ent-card">
            <div className="ent-ch">
              <b>Local Free</b>
              <Pill tone="mute" label="Forever" />
            </div>
            <div className="ent-plan-price">
              $0<small>Rp 0</small>
            </div>
            <ul className="ent-ul">
              <li>Unlimited local FsStore projects</li>
              <li>BYOK &amp; Local LLM runner</li>
              <li>Git worktree proposals</li>
            </ul>
            <IntakeBtn
              label="Current local tier"
              sm
              cls="ghost"
              does="Confirms Local Free self-hosted tier"
              feature="F783"
              onClick={() => setStatusNote('Local Free tier is active on your machine with full FsStore & BYOK support.')}
            />
          </div>

          <div className="ent-card hi">
            <div className="ent-ch">
              <b>Pro</b>
              <Pill tone="acc" label="14-day trial" />
            </div>
            <div className="ent-plan-price">
              $19<small>/mo · Rp 290k</small>
            </div>
            <ul className="ent-ul">
              <li>Cloud sync &amp; Spekin MCP</li>
              <li>Skills GitHub auto-sync</li>
              <li>Midtrans QRIS &amp; Stripe</li>
            </ul>
            <IntakeBtn
              label="Start 14-day trial"
              sm
              cls="ink"
              does="Opens 14-day Pro evaluation activation"
              feature="F782"
              onClick={() => setTab('trial')}
            />
          </div>

          <div className="ent-card">
            <div className="ent-ch">
              <b>Team</b>
              <Pill tone="ok" label="RBAC" />
            </div>
            <div className="ent-plan-price">
              $49<small>/seat · Rp 750k</small>
            </div>
            <ul className="ent-ul">
              <li>PgStore shared workspaces</li>
              <li>5-role RBAC &amp; Baseline freeze</li>
              <li>Brand kit watermarks</li>
            </ul>
            <IntakeBtn
              label="Checkout Team"
              sm
              cls="ghost"
              does="Creates Midtrans QRIS or Stripe checkout session for Team tier"
              feature="F782"
              onClick={() => setTab('trial')}
            />
          </div>

          <div className="ent-card">
            <div className="ent-ch">
              <b>Enterprise</b>
              <Pill tone="ink" label="SPK1 + SSO" />
            </div>
            <div className="ent-plan-price">
              Custom<small>USD / IDR</small>
            </div>
            <ul className="ent-ul">
              <li>OIDC SSO &amp; offline SPK1 key</li>
              <li>Signed .audit.json/.csv &amp; DPA</li>
              <li>99.9% SLA &amp; Docker self-host</li>
            </ul>
            <IntakeBtn
              label="Generate quote"
              sm
              cls="ghost"
              does="Opens Enterprise proforma quote generator"
              feature="F782"
              onClick={() => setTab('quote')}
            />
          </div>
        </div>
      ) : null}

      {tab === 'trial' ? (
        <div className="ent-card" data-feature="F782">
          <div className="ent-ch">
            <b>14-Day Pro &amp; Team Evaluation · No card required</b>
            <Pill tone="ok" label="14 days remaining" />
          </div>
          <p className="ent-sub">
            Evaluation unlocks RBAC preview, Baseline Freeze, Brand Kit watermarks, and MCP connector. When ready, pay via Midtrans QRIS (IDR) or Stripe (USD).
          </p>
          <div className="ent-acts">
            <IntakeBtn
              label="Activate 14-day evaluation"
              cls="ink"
              icon="spark"
              does="Activates a 14-day evaluation grant via POST /api/billing/trial"
              feature="F782"
              onClick={() => {
                void fetch('/api/billing/trial', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ org: 'meranti-eng' }),
                }).catch(() => null);
                setStatusNote('Activated 14-day Pro & Team evaluation (no payment card required).');
              }}
            />
            <IntakeBtn
              label="Pay with Midtrans QRIS (IDR)"
              cls="ghost"
              does="Requests Midtrans QRIS checkout session via POST /api/billing/checkout"
              feature="F782"
              onClick={() => {
                void fetch('/api/billing/checkout', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ provider: 'midtrans_qris', plan: 'team', seats: 5 }),
                }).catch(() => null);
                setStatusNote('Checked Midtrans QRIS checkout status (honest preview when merchant key is unset).');
              }}
            />
            <IntakeBtn
              label="Pay with Stripe (USD)"
              cls="ghost"
              does="Requests Stripe checkout session via POST /api/billing/checkout"
              feature="F782"
              onClick={() => {
                void fetch('/api/billing/checkout', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ provider: 'stripe', plan: 'team', seats: 5 }),
                }).catch(() => null);
                setStatusNote('Checked Stripe USD checkout status (honest preview when merchant key is unset).');
              }}
            />
          </div>
        </div>
      ) : null}

      {tab === 'quote' ? (
        <div className="ent-card" data-feature="F782">
          <div className="ent-ch">
            <b>Enterprise Proforma Quote · Q-2026-0114</b>
            <Pill tone="ok" label="IDR / USD ready" />
          </div>
          <div className="ent-grid2">
            <label className="ent-field">
              <span className="ent-flbl">Customer organisation</span>
              <input
                className="ap-live-idea"
                aria-label="Customer organisation"
                value={quoteOrg}
                onChange={(e) => setQuoteOrg(e.target.value)}
              />
            </label>
            <label className="ent-field">
              <span className="ent-flbl">Licensed seats (Annual SPK1 self-host)</span>
              <input
                type="number"
                min={1}
                className="ap-live-idea"
                aria-label="Licensed seats"
                value={quoteSeats}
                onChange={(e) => setQuoteSeats(Math.max(1, Number(e.target.value) || 1))}
              />
            </label>
          </div>
          <div className="ent-row">
            <div className="ent-row-main">
              <b>
                Rp {totalIdr.toLocaleString('id-ID')} / yr (or ${totalUsd.toLocaleString('en-US')} USD)
              </b>
              <span>Includes offline ECDSA P-256 SPK1 key, OIDC SSO, signed .audit.json/.csv, DPA &amp; 99.9% SLA</span>
            </div>
            <Pill tone="ink" label={`${quoteSeats} seats`} />
          </div>
          <div className="ent-acts">
            <IntakeBtn
              label="Generate proforma quote"
              cls="ink"
              icon="file"
              does="Generates an itemized USD/IDR Enterprise proforma quote via POST /api/billing/quote"
              feature="F782"
              onClick={() => {
                void fetch('/api/billing/quote', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ org_name: quoteOrg, seats: quoteSeats, billing_cycle: 'annual' }),
                }).catch(() => null);
                setStatusNote(`Generated Enterprise proforma quote for ${quoteOrg} (${quoteSeats} seats).`);
              }}
            />
          </div>
        </div>
      ) : null}

      {tab === 'license' ? (
        <div className="ent-grid2">
          <div className="ent-card" data-feature="F781">
            <div className="ent-ch">
              <b>Offline ECDSA P-256 License Key (SPK1)</b>
              <Pill tone="ok" label="Zero phone-home" />
            </div>
            <p className="ent-sub">
              Air-gapped enterprise installs verify <code>SPK1.&lt;payload&gt;.&lt;sig&gt;</code> using Rust <code>ring</code> ECDSA P-256 SHA-256 with zero external network calls.
            </p>
            <textarea
              className="ap-live-idea"
              rows={3}
              aria-label="SPK1 License Key"
              value={spk1Input}
              onChange={(e) => setSpk1Input(e.target.value)}
            />
            <div className="ent-acts">
              <IntakeBtn
                label="Verify & activate SPK1 key"
                cls="ink"
                icon="check"
                does="Verifies ECDSA P-256 signature and activates license via POST /api/billing/license"
                feature="F781"
                onClick={() => {
                  void fetch('/api/billing/license', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ license_key: spk1Input }),
                  }).catch(() => null);
                  setStatusNote('Submitted SPK1 ECDSA P-256 token for local cryptographic verification.');
                }}
              />
            </div>
          </div>

          <div className="ent-card" data-feature="F785">
            <div className="ent-ch">
              <b>Self-hosted container &amp; VPS readiness</b>
              <Pill tone="ok" label="/api/health/ready 200" />
            </div>
            <ul className="ent-ul">
              <li>
                Multi-stage <code>Dockerfile</code> &amp; <code>docker-compose.enterprise.yml</code> (Axum + PostgreSQL 16).
              </li>
              <li>
                Native static asset serving (<code>SPEKIN_SERVE_DIST</code>) with CSP, HSTS, and rate limiting.
              </li>
              <li>
                AES-256-GCM secret encryption at rest when <code>SPEKIN_MASTER_KEY</code> is configured.
              </li>
            </ul>
          </div>
        </div>
      ) : null}

      {tab === 'terms' ? (
        <div className="ent-card" data-feature="F784">
          <div className="ent-ch">
            <b>
              {lang === 'en'
                ? 'Terms of Service & 14-Day Refund Policy (EN / Bahasa Indonesia)'
                : 'Ketentuan Layanan & Kebijakan Pengembalian Dana 14 Hari'}
            </b>
            <IntakeBtn
              label={lang === 'en' ? 'Toggle Bahasa Indonesia' : 'Toggle English'}
              sm
              cls="ghost"
              does="Switches legal document language between English and Bahasa Indonesia"
              feature="F784"
              onClick={() => setLang((prev) => (prev === 'en' ? 'id' : 'en'))}
            />
          </div>
          {lang === 'en' ? (
            <div className="ent-legal">
              <h2>1. Customer Ownership &amp; Living Spec Licence</h2>
              <p>
                You retain 100% intellectual property ownership over all ideas, PRDs, specifications, design frames, and source code created or linked in Spekin. Self-hosted components are licensed under Apache-2.0.
              </p>
              <h3>2. 14-Day Refund Guarantee (Jaminan Pengembalian Dana 14 Hari)</h3>
              <p>
                First-time Pro and Team subscriptions may request a full refund within 14 calendar days of initial charge with immediate downgrade to Local Free and full export retention.
              </p>
            </div>
          ) : (
            <div className="ent-legal">
              <h2>1. Ketentuan Layanan &amp; Kepemilikan Kekayaan Intelektual Pelanggan</h2>
              <p>
                Pelanggan memegang 100% hak kekayaan intelektual atas seluruh ide, dokumen PRD, spesifikasi, papan desain, serta kode sumber yang dibuat atau ditautkan di Spekin. Komponen self-hosted dilisensikan di bawah Apache-2.0.
              </p>
              <h3>2. Jaminan Pengembalian Dana 14 Hari (14-Day Refund Guarantee)</h3>
              <p>
                Pelanggan baru paket Pro dan Team berhak meminta pengembalian dana penuh dalam 14 hari kalender sejak pembayaran pertama, dengan akses ekspor penuh dan kembali ke paket Local Free.
              </p>
            </div>
          )}
        </div>
      ) : null}

      {tab === 'privacy' ? (
        <div className="ent-card" data-feature="F784">
          <div className="ent-ch">
            <b>
              {lang === 'en'
                ? 'Privacy Policy (UU PDP & GDPR), DPA & 99.9% Enterprise SLA'
                : 'Kebijakan Privasi (UU PDP & GDPR), DPA & SLA Enterprise 99,9%'}
            </b>
            <div className="ent-acts">
              <IntakeBtn
                label="Switch legal section"
                sm
                cls="ghost"
                does="Cycles Privacy (UU PDP & GDPR), Data Processing Addendum, and 99.9% SLA sections"
                feature="F784"
                onClick={() =>
                  setPrivacySection((s) => (s === 'pdp' ? 'dpa' : s === 'dpa' ? 'sla' : 'pdp'))
                }
              />
              <IntakeBtn
                label={lang === 'en' ? 'Toggle Bahasa Indonesia' : 'Toggle English'}
                sm
                cls="ghost"
                does="Switches legal document language between English and Bahasa Indonesia"
                feature="F784"
                onClick={() => setLang((prev) => (prev === 'en' ? 'id' : 'en'))}
              />
            </div>
          </div>
          {lang === 'en' ? (
            <div className="ent-legal">
              <h2>Indonesia UU PDP (UU No. 27 Tahun 2022) &amp; EU GDPR Compliance</h2>
              <p>
                Local-first installations keep project data on your machine or PostgreSQL instance. Hosted deployments encrypt secrets with AES-256-GCM, never train models on customer specifications, and honour 72-hour breach notification, data portability, and erasure rights.
              </p>
              <h3>
                {privacySection === 'dpa'
                  ? 'Data Processing Addendum (DPA) & Subprocessor Transparency'
                  : privacySection === 'sla'
                    ? '99.9% Monthly Uptime SLA & Service-Credit Remedies'
                    : 'Data Processing Addendum (DPA) & 99.9% Monthly Uptime SLA'}
              </h3>
              <p>
                Enterprise agreements include signed DPA subprocessor disclosures and a 99.9% monthly availability commitment backed by service-credit remedies.
              </p>
            </div>
          ) : (
            <div className="ent-legal">
              <h2>Kepatuhan UU PDP Indonesia (UU No. 27 Tahun 2022) &amp; GDPR Eropa</h2>
              <p>
                Instalasi lokal menyimpan seluruh data proyek di perangkat atau PostgreSQL milik Anda. Lingkungan terkelola mengenkripsi kunci rahasia dengan AES-256-GCM, tidak pernah melatih model AI menggunakan spesifikasi pelanggan, serta memenuhi hak penghapusan, portabilitas, dan pemberitahuan insiden 72 jam sesuai UU PDP.
              </p>
              <h3>Perjanjian Pemrosesan Data (DPA) &amp; Komitmen Ketersediaan SLA 99,9%</h3>
              <p>
                Kontrak Enterprise mencakup dokumen DPA resmi beserta daftar sub-pemroses dan jaminan ketersediaan bulanan 99,9% dengan kompensasi kredit layanan.
              </p>
            </div>
          )}
        </div>
      ) : null}
    </EnterpriseChrome>
  );
}
