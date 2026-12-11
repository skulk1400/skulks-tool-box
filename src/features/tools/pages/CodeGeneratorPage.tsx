import { useMemo, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Barcode as BarcodeIcon, Braces, Dices, Fingerprint, LayoutTemplate, QrCode as QrCodeIcon, Regex as RegexIcon, Sparkles, Table2, Terminal } from 'lucide-react';
import { CopyButton, ErrorCallout, PasteButton, SaveBlobButton, SaveTextButton, ToolHeader } from '../components/ToolBits';
import { SegmentedControl } from '../../../components/Controls';
import { BARCODE_FORMATS, buildQrPayload, normalizeBarcodeValue, type BarcodeFormat, type QrPayloadInput, type QrPayloadKind } from '../lib/codePayloads';
import { buildQrMatrix, qrMatrixToSvg, type QrEcc } from '../lib/qrCode';
import { renderBarcodeSvg, svgToPngBlob } from '../lib/barcodeRender';
import { curlToFetch, jsonToTypeScript, jsonToZod, mockFromSampleJson, randomToken, scaffold, sqlCreateTableToTypes, toIdentifiers, uuidV4, uuidV7, type ScaffoldKind, type TokenCharset } from '../lib/codegen';
import { runRegexLab, type RegexLabResult } from '../lib/regexLab';

type PackTab = 'codes' | 'dev';
type CodeMode = 'qr' | 'barcode';
type DevTool = 'json-ts' | 'json-zod' | 'sql' | 'curl' | 'ids' | 'mock' | 'scaffold' | 'regex';

const QR_KINDS: Array<{ id: QrPayloadKind; label: string }> = [
  { id: 'url', label: 'Link' }, { id: 'wifi', label: 'Wi-Fi' }, { id: 'vcard', label: 'Contact' },
  { id: 'text', label: 'Text' }, { id: 'email', label: 'Email' }, { id: 'tel', label: 'Phone' },
  { id: 'sms', label: 'SMS' }, { id: 'geo', label: 'Location' },
];

const DEV_TOOLS: Array<{ id: DevTool; label: string; icon: ReactNode }> = [
  { id: 'json-ts', label: 'JSON → TS', icon: <Braces size={14} /> },
  { id: 'json-zod', label: 'JSON → Zod', icon: <Braces size={14} /> },
  { id: 'sql', label: 'SQL → TS', icon: <Table2 size={14} /> },
  { id: 'curl', label: 'cURL → fetch', icon: <Terminal size={14} /> },
  { id: 'ids', label: 'UUID & tokens', icon: <Fingerprint size={14} /> },
  { id: 'mock', label: 'Mock data', icon: <Dices size={14} /> },
  { id: 'scaffold', label: 'Scaffold', icon: <LayoutTemplate size={14} /> },
  { id: 'regex', label: 'Regex lab', icon: <RegexIcon size={14} /> },
];

function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="codegen-field">
      <span className="field-label">{label}</span>
      {children}
      {hint && <small className="field-hint">{hint}</small>}
    </label>
  );
}

function OutputPane({ code, fileName, mime = 'text/plain', warnings = [] }: { code: string; fileName: string; mime?: string; warnings?: string[] }) {
  return (
    <div className="codegen-output">
      {warnings.length > 0 && <ul className="codegen-warnings">{warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
      <pre className="codegen-pre" tabIndex={0}><code>{code || 'Output appears here.'}</code></pre>
      <div className="button-row">
        <CopyButton text={code} disabled={!code} />
        <SaveTextButton text={code} fileName={fileName} mimeType={mime} disabled={!code} />
      </div>
    </div>
  );
}

export function CodeGeneratorPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const pack: PackTab = searchParams.get('tab') === 'dev' ? 'dev' : 'codes';

  // ----- QR / Barcode state -----
  const [mode, setMode] = useState<CodeMode>('qr');
  const [qrInput, setQrInput] = useState<QrPayloadInput>({ kind: 'url', text: 'https://skulks-tool-box.vercel.app/', security: 'WPA' });
  const [ecc, setEcc] = useState<QrEcc>('M');
  const [dark, setDark] = useState('#111418');
  const [light, setLight] = useState('#ffffff');
  const [barcodeFormat, setBarcodeFormat] = useState<BarcodeFormat>('CODE128');
  const [barcodeValue, setBarcodeValue] = useState('STB-0008');
  const [svg, setSvg] = useState('');
  const [png, setPng] = useState<Blob | null>(null);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [codeNote, setCodeNote] = useState<string | null>(null);

  const patchQr = (patch: Partial<QrPayloadInput>) => setQrInput((prev) => ({ ...prev, ...patch }));

  const generateCode = async () => {
    setCodeError(null); setCodeNote(null); setPng(null);
    try {
      let markup: string;
      if (mode === 'qr') {
        const payload = buildQrPayload(qrInput);
        const matrix = buildQrMatrix(payload, ecc);
        markup = qrMatrixToSvg(matrix, { dark, light, pixelSize: 720 });
        setCodeNote(`QR v${matrix.version} · error correction ${ecc} · ${matrix.size}×${matrix.size} modules`);
      } else {
        const result = await renderBarcodeSvg(barcodeFormat, barcodeValue, { lineColor: dark, background: light });
        markup = result.svg;
        setCodeNote(result.appendedCheckDigit ? `Check digit added automatically → ${result.displayValue}` : result.displayValue);
      }
      setSvg(markup);
      setPng(await svgToPngBlob(markup, 2));
    } catch (error) {
      setSvg('');
      setCodeError(error instanceof Error ? error.message : 'Could not generate this code.');
    }
  };

  const barcodeHint = useMemo(() => BARCODE_FORMATS.find((f) => f.id === barcodeFormat)?.hint ?? '', [barcodeFormat]);

  // ----- Dev & Data state -----
  const [devTool, setDevTool] = useState<DevTool>('json-ts');
  const [rootName, setRootName] = useState('ApiResponse');
  const [devInput, setDevInput] = useState('{\n  "id": 1,\n  "name": "Amina",\n  "email": "amina@example.com",\n  "active": true,\n  "tags": ["stb"]\n}');
  const [devOutput, setDevOutput] = useState('');
  const [devFile, setDevFile] = useState('output.ts');
  const [devWarnings, setDevWarnings] = useState<string[]>([]);
  const [devError, setDevError] = useState<string | null>(null);
  const [includeAuth, setIncludeAuth] = useState(false);
  const [tokenLen, setTokenLen] = useState(32);
  const [tokenCharset, setTokenCharset] = useState<TokenCharset>('base64url');
  const [mockCount, setMockCount] = useState(5);
  const [mockSeed, setMockSeed] = useState(42);
  const [scaffoldKind, setScaffoldKind] = useState<ScaffoldKind>('react-component');
  const [scaffoldName, setScaffoldName] = useState('Offline Badge');
  const [regexPattern, setRegexPattern] = useState('\\b[\\w.+-]+@[\\w-]+\\.[a-z]{2,}\\b');
  const [regexFlags, setRegexFlags] = useState('gi');
  const [regexResult, setRegexResult] = useState<RegexLabResult | null>(null);

  const runDev = () => {
    setDevError(null); setDevWarnings([]); setRegexResult(null);
    try {
      switch (devTool) {
        case 'json-ts': {
          const r = jsonToTypeScript(devInput, rootName);
          setDevOutput(r.code); setDevWarnings(r.warnings); setDevFile(`${toIdentifiers(rootName).kebab}.ts`);
          break;
        }
        case 'json-zod': {
          const r = jsonToZod(devInput, rootName);
          setDevOutput(r.code); setDevWarnings(r.warnings); setDevFile(`${toIdentifiers(rootName).kebab}.schema.ts`);
          break;
        }
        case 'sql': {
          const r = sqlCreateTableToTypes(devInput, rootName === 'ApiResponse' ? '' : rootName);
          setDevOutput(`${r.code}\n// Typed mock row\nexport const mock${r.interfaceName}: ${r.interfaceName} = ${JSON.stringify(r.mockRow, null, 2)};\n`);
          setDevWarnings(r.warnings); setDevFile(`${toIdentifiers(r.tableName).kebab}.ts`);
          break;
        }
        case 'curl': {
          const r = curlToFetch(devInput, { includeAuth });
          setDevOutput(r.code); setDevWarnings(r.warnings); setDevFile('request.ts');
          break;
        }
        case 'ids': {
          const lines = [
            '// UUID v4 (random, RFC 9562)', ...Array.from({ length: 5 }, () => uuidV4()),
            '', '// UUID v7 (time-ordered, RFC 9562)', ...Array.from({ length: 5 }, () => uuidV7()),
            '', `// ${tokenLen}-char ${tokenCharset} tokens (CSPRNG, unbiased)`, ...Array.from({ length: 4 }, () => randomToken(tokenLen, tokenCharset)),
          ];
          setDevOutput(lines.join('\n')); setDevFile('stb-identifiers.txt');
          break;
        }
        case 'mock': {
          const r = mockFromSampleJson(devInput, mockCount, mockSeed);
          setDevOutput(r.code); setDevWarnings(r.warnings); setDevFile(`mock-${r.rows}-rows.json`);
          break;
        }
        case 'scaffold': {
          setDevOutput(scaffold(scaffoldKind, scaffoldName));
          const ids = toIdentifiers(scaffoldName);
          setDevFile(scaffoldKind === 'html-page' ? `${ids.kebab}.html` : scaffoldKind === 'foundry-tool-card' ? `${ids.pascal}Page.tsx` : `${ids.pascal}.tsx`);
          break;
        }
        case 'regex': {
          const r = runRegexLab(regexPattern, regexFlags, devInput);
          setRegexResult(r);
          setDevWarnings(r.warning ? [r.warning] : []);
          setDevOutput(r.matches.map((m, i) => `${String(i + 1).padStart(3, ' ')}. [${m.index}–${m.end}] ${JSON.stringify(m.match)}${m.groups.length ? `  groups: ${m.groups.map((g) => JSON.stringify(g)).join(', ')}` : ''}`).join('\n'));
          setDevFile('regex-matches.txt');
          break;
        }
      }
    } catch (error) {
      setDevOutput('');
      setDevError(error instanceof Error ? error.message : 'Generator failed.');
    }
  };

  const selectDevTool = (id: DevTool) => {
    setDevTool(id); setDevError(null); setDevOutput(''); setRegexResult(null);
    if (id === 'sql') setDevInput('CREATE TABLE users (\n  id BIGSERIAL PRIMARY KEY,\n  email VARCHAR(255) NOT NULL,\n  display_name TEXT,\n  is_active BOOLEAN NOT NULL DEFAULT TRUE,\n  created_at TIMESTAMPTZ NOT NULL\n);');
    else if (id === 'curl') setDevInput("curl 'https://api.example.com/v1/items' \\\n  -H 'Authorization: Bearer YOUR_TOKEN' \\\n  --json '{\"name\":\"STB clip\"}'");
    else if (id === 'regex') setDevInput('Contact amina@stb.app or support@skulks.co.ke — not an email: foo@');
    else if (id === 'json-ts' || id === 'json-zod' || id === 'mock') setDevInput('{\n  "id": 1,\n  "name": "Amina",\n  "email": "amina@example.com",\n  "active": true,\n  "tags": ["stb"]\n}');
  };

  return (
    <div className="page view-stack">
      <ToolHeader id="code-generator" chip="2 offline packs" chipTone="accent" />

      <SegmentedControl<PackTab>
        label="Code Generator pack"
        value={pack}
        onChange={(tab) => setSearchParams(tab === 'dev' ? { tab: 'dev' } : {}, { replace: true })}
        options={[
          { value: 'codes', label: <><QrCodeIcon size={15} /> QR & Barcodes</> },
          { value: 'dev', label: <><Braces size={15} /> Dev & Data</> },
        ]}
      />

      {pack === 'codes' ? (
        <>
          <SegmentedControl<CodeMode>
            label="Code type"
            value={mode}
            onChange={(m) => { setMode(m); setSvg(''); setPng(null); setCodeError(null); }}
            options={[{ value: 'qr', label: <><QrCodeIcon size={14} /> QR code</> }, { value: 'barcode', label: <><BarcodeIcon size={14} /> Barcode</> }]}
          />
          <section className="tool-card">
            {mode === 'qr' ? (
              <>
                <div className="chip-grid">
                  {QR_KINDS.map((k) => (
                    <button key={k.id} type="button" className={`chip-button ${qrInput.kind === k.id ? 'is-active' : ''}`} onClick={() => patchQr({ kind: k.id })}>{k.label}</button>
                  ))}
                </div>
                <div className="codegen-form-grid">
                  {(qrInput.kind === 'url' || qrInput.kind === 'text') && (
                    <Field label={qrInput.kind === 'url' ? 'Link' : 'Text'}>
                      <textarea className="code-textarea" rows={qrInput.kind === 'text' ? 4 : 2} value={qrInput.text ?? ''} onChange={(e) => patchQr({ text: e.target.value })} />
                    </Field>
                  )}
                  {qrInput.kind === 'wifi' && (
                    <>
                      <Field label="Network name (SSID)"><input value={qrInput.ssid ?? ''} onChange={(e) => patchQr({ ssid: e.target.value })} placeholder="Home Wi-Fi" /></Field>
                      <Field label="Password"><input type="text" autoComplete="off" value={qrInput.password ?? ''} onChange={(e) => patchQr({ password: e.target.value })} /></Field>
                      <Field label="Security">
                        <select value={qrInput.security} onChange={(e) => patchQr({ security: e.target.value as 'WPA' | 'WEP' | 'nopass' })}>
                          <option value="WPA">WPA / WPA2 / WPA3</option><option value="WEP">WEP</option><option value="nopass">Open network</option>
                        </select>
                      </Field>
                      <label className="inline-check"><input type="checkbox" checked={qrInput.hidden ?? false} onChange={(e) => patchQr({ hidden: e.target.checked })} /> Hidden network</label>
                    </>
                  )}
                  {qrInput.kind === 'vcard' && (
                    <>
                      <Field label="First name"><input value={qrInput.firstName ?? ''} onChange={(e) => patchQr({ firstName: e.target.value })} /></Field>
                      <Field label="Last name"><input value={qrInput.lastName ?? ''} onChange={(e) => patchQr({ lastName: e.target.value })} /></Field>
                      <Field label="Organization"><input value={qrInput.org ?? ''} onChange={(e) => patchQr({ org: e.target.value })} /></Field>
                      <Field label="Phone"><input value={qrInput.phone ?? ''} onChange={(e) => patchQr({ phone: e.target.value })} placeholder="+2547…" /></Field>
                      <Field label="Email"><input value={qrInput.email ?? ''} onChange={(e) => patchQr({ email: e.target.value })} /></Field>
                      <Field label="Website"><input value={qrInput.website ?? ''} onChange={(e) => patchQr({ website: e.target.value })} /></Field>
                      <Field label="Note"><input value={qrInput.note ?? ''} onChange={(e) => patchQr({ note: e.target.value })} /></Field>
                    </>
                  )}
                  {qrInput.kind === 'email' && (
                    <>
                      <Field label="To"><input value={qrInput.email ?? ''} onChange={(e) => patchQr({ email: e.target.value })} /></Field>
                      <Field label="Subject"><input value={qrInput.subject ?? ''} onChange={(e) => patchQr({ subject: e.target.value })} /></Field>
                      <Field label="Body"><textarea className="code-textarea" rows={3} value={qrInput.body ?? ''} onChange={(e) => patchQr({ body: e.target.value })} /></Field>
                    </>
                  )}
                  {(qrInput.kind === 'tel' || qrInput.kind === 'sms') && (
                    <>
                      <Field label="Phone number"><input value={qrInput.phone ?? ''} onChange={(e) => patchQr({ phone: e.target.value })} placeholder="+254712345678" /></Field>
                      {qrInput.kind === 'sms' && <Field label="Message"><textarea className="code-textarea" rows={2} value={qrInput.body ?? ''} onChange={(e) => patchQr({ body: e.target.value })} /></Field>}
                    </>
                  )}
                  {qrInput.kind === 'geo' && (
                    <>
                      <Field label="Latitude"><input inputMode="decimal" value={qrInput.lat ?? ''} onChange={(e) => patchQr({ lat: e.target.value })} placeholder="-1.1466" /></Field>
                      <Field label="Longitude"><input inputMode="decimal" value={qrInput.lon ?? ''} onChange={(e) => patchQr({ lon: e.target.value })} placeholder="36.9609" /></Field>
                    </>
                  )}
                  <Field label="Error correction" hint="H survives print damage / stickers best.">
                    <select value={ecc} onChange={(e) => setEcc(e.target.value as QrEcc)}>
                      <option value="L">L · 7%</option><option value="M">M · 15% (default)</option><option value="Q">Q · 25%</option><option value="H">H · 30%</option>
                    </select>
                  </Field>
                </div>
              </>
            ) : (
              <div className="codegen-form-grid">
                <Field label="Symbology">
                  <select value={barcodeFormat} onChange={(e) => { const f = e.target.value as BarcodeFormat; setBarcodeFormat(f); setBarcodeValue(f === 'EAN13' ? '400638133393' : f === 'UPC' ? '03600029145' : f === 'EAN8' ? '9638507' : f === 'ITF14' ? '1001234500001' : f === 'pharmacode' ? '12345' : 'STB-0008'); }}>
                    {BARCODE_FORMATS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
                  </select>
                </Field>
                <Field label="Value" hint={barcodeHint}>
                  <input value={barcodeValue} onChange={(e) => setBarcodeValue(e.target.value)} className="mono" />
                </Field>
                {['EAN13', 'EAN8', 'UPC', 'ITF14'].includes(barcodeFormat) && (
                  <button type="button" className="text-link" onClick={() => {
                    try { setBarcodeValue(normalizeBarcodeValue(barcodeFormat, barcodeValue).value); setCodeError(null); }
                    catch (error) { setCodeError(error instanceof Error ? error.message : 'Invalid value.'); }
                  }}>Validate / add GS1 check digit</button>
                )}
              </div>
            )}

            <div className="codegen-style-row">
              <label>Dark <input type="color" value={dark} onChange={(e) => setDark(e.target.value)} /></label>
              <label>Light <input type="color" value={light} onChange={(e) => setLight(e.target.value)} /></label>
              <button type="button" className="button button-primary" onClick={() => void generateCode()}><Sparkles size={15} /> Generate offline</button>
            </div>
            <ErrorCallout message={codeError} />
          </section>

          {svg && (
            <section className="tool-card codegen-preview-card">
              {/* SVG is built by qrMatrixToSvg/jsbarcode from validated hex colors & numeric geometry only. */}
              <div className="codegen-svg-stage" dangerouslySetInnerHTML={{ __html: svg }} />
              {codeNote && <p className="field-hint">{codeNote}</p>}
              <div className="button-row">
                <SaveTextButton text={svg} fileName={mode === 'qr' ? 'stb-qr.svg' : `stb-${barcodeFormat.toLowerCase()}.svg`} mimeType="image/svg+xml" label="Save SVG" />
                <SaveBlobButton blob={png} fileName={mode === 'qr' ? 'stb-qr.png' : `stb-${barcodeFormat.toLowerCase()}.png`} label="Save PNG" primary />
                <CopyButton text={mode === 'qr' ? buildSafePreview(qrInput) : barcodeValue} label="Copy payload" />
              </div>
            </section>
          )}
        </>
      ) : (
        <>
          <div className="chip-grid dev-tool-grid">
            {DEV_TOOLS.map((t) => (
              <button key={t.id} type="button" className={`chip-button ${devTool === t.id ? 'is-active' : ''}`} onClick={() => selectDevTool(t.id)}>
                {t.icon} {t.label}
              </button>
            ))}
          </div>
          <section className="tool-card">
            <div className="codegen-form-grid">
              {['json-ts', 'json-zod', 'sql'].includes(devTool) && (
                <Field label="Type / root name"><input value={rootName} onChange={(e) => setRootName(e.target.value)} /></Field>
              )}
              {devTool === 'ids' && (
                <>
                  <Field label="Token length"><input type="number" min={8} max={512} value={tokenLen} onChange={(e) => setTokenLen(Number(e.target.value))} /></Field>
                  <Field label="Alphabet">
                    <select value={tokenCharset} onChange={(e) => setTokenCharset(e.target.value as TokenCharset)}>
                      <option value="base64url">Base64URL</option><option value="hex">Hex</option><option value="alphanumeric">Alphanumeric</option><option value="digits">Digits (OTP/PIN)</option>
                    </select>
                  </Field>
                </>
              )}
              {devTool === 'mock' && (
                <>
                  <Field label="Rows"><input type="number" min={1} max={200} value={mockCount} onChange={(e) => setMockCount(Number(e.target.value))} /></Field>
                  <Field label="Seed (repeatable)"><input type="number" value={mockSeed} onChange={(e) => setMockSeed(Number(e.target.value))} /></Field>
                </>
              )}
              {devTool === 'scaffold' && (
                <>
                  <Field label="Name"><input value={scaffoldName} onChange={(e) => setScaffoldName(e.target.value)} /></Field>
                  <Field label="Template">
                    <select value={scaffoldKind} onChange={(e) => setScaffoldKind(e.target.value as ScaffoldKind)}>
                      <option value="react-component">React component</option>
                      <option value="foundry-tool-card">STB Foundry tool page</option>
                      <option value="html-page">Offline HTML page</option>
                    </select>
                  </Field>
                </>
              )}
              {devTool === 'regex' && (
                <>
                  <Field label="Pattern"><input className="mono" value={regexPattern} onChange={(e) => setRegexPattern(e.target.value)} /></Field>
                  <Field label="Flags"><input className="mono" value={regexFlags} onChange={(e) => setRegexFlags(e.target.value)} maxLength={8} /></Field>
                </>
              )}
              {devTool === 'curl' && (
                <label className="inline-check">
                  <input type="checkbox" checked={includeAuth} onChange={(e) => setIncludeAuth(e.target.checked)} />
                  Embed -u Basic credentials (off = redacted safely)
                </label>
              )}
            </div>

            {!['ids', 'scaffold'].includes(devTool) && (
              <>
                <div className="pane-toolbar">
                  <span className="field-label">{devTool === 'regex' ? 'Test text' : devTool === 'curl' ? 'cURL command' : devTool === 'sql' ? 'CREATE TABLE statement' : 'JSON input'}</span>
                  <PasteButton onText={setDevInput} />
                </div>
                <textarea className="code-textarea tall mono" value={devInput} onChange={(e) => setDevInput(e.target.value)} spellCheck={false} />
              </>
            )}
            <div className="button-row" style={{ marginTop: 10 }}>
              <button type="button" className="button button-primary" onClick={runDev}><Sparkles size={15} /> Generate</button>
              {regexResult && <span className="status-chip is-accent">{regexResult.matches.length} matches · {regexResult.elapsedMs} ms{regexResult.truncated ? ' · capped' : ''}</span>}
            </div>
            <ErrorCallout message={devError} />
            {(devOutput || devTool) && <OutputPane code={devOutput} fileName={devFile} mime={devFile.endsWith('.json') ? 'application/json' : 'text/plain'} warnings={devWarnings} />}
          </section>
        </>
      )}
      <p className="field-hint" style={{ textAlign: 'center' }}>
        Everything on this page runs on-device. QR via MIT uqr · barcodes via MIT JsBarcode · Wi-Fi passwords and tokens never leave STB.
      </p>
    </div>
  );
}

function buildSafePreview(input: QrPayloadInput): string {
  try {
    if (input.kind === 'wifi') return `Wi-Fi SSID: ${input.ssid ?? ''} (password intentionally not copied)`;
    return buildQrPayload(input);
  } catch { return ''; }
}
