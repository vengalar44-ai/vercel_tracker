import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle, ArrowRight, BriefcaseBusiness, Building2, CalendarDays, Check,
  CheckCircle2, ChevronDown, CircleHelp, ClipboardCheck, Cloud, CloudUpload,
  ExternalLink, FileImage, FileText, ImagePlus, Link2, LoaderCircle, LockKeyhole,
  LogOut, MapPin, RotateCcw, Save, ScanSearch, ShieldCheck, Sparkles, Upload,
  X, Zap
} from 'lucide-react';
import { api, compressImage, detailsFromExtracted, guessFields, localDateValue } from './lib/api.js';

const STAGES = ['To Apply', 'Applied', 'Online Assessment', 'Interview', 'Offer', 'Rejected', 'Withdrawn', 'Closed'];
const emptyForm = () => ({
  company: '', position: '', location: '', jobUrl: '', dateApplied: localDateValue(),
  stage: 'Applied', nextAction: '', notes: '', jobDetails: ''
});

function StatusPill({ ok, label }) {
  return <span className={`status-pill ${ok ? 'is-ok' : 'is-muted'}`}><span className="status-dot" />{label}</span>;
}

function LoginScreen({ onLogin, googleLoginEnabled, passwordLoginEnabled }) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showPasswordForm, setShowPasswordForm] = useState(!googleLoginEnabled);
  async function submit(event) {
    event.preventDefault();
    setBusy(true); setError('');
    try { await onLogin(password); }
    catch (err) { setError(err.message || 'Could not sign in.'); }
    finally { setBusy(false); }
  }
  return (
    <main className="login-shell">
      <div className="login-glow login-glow-one" /><div className="login-glow login-glow-two" />
      <section className="login-card">
        <div className="brand-mark"><BriefcaseBusiness size={22} /></div>
        <div className="eyebrow">PRIVATE PLACEMENT WORKSPACE</div>
        <h1>Placement <span>Copilot</span></h1>
        <p className="login-copy">Sign in to capture job posts, extract eligibility details and update your application tracker.</p>
        {googleLoginEnabled && (
          <div className="login-form" style={{ marginBottom: showPasswordForm ? '16px' : '0' }}>
            <a className="primary-button login-button" href="/api/google-oauth?action=start" style={{ textDecoration: 'none', justifyContent: 'center' }}>
              <ExternalLink size={17} /> Sign in with Google
            </a>
            {passwordLoginEnabled && (
              <button
                type="button"
                className="text-link"
                onClick={() => setShowPasswordForm(v => !v)}
                style={{ justifyContent: 'center', marginTop: '6px' }}
              >
                {showPasswordForm ? 'Hide workspace password' : 'Sign in with workspace password instead'}
              </button>
            )}
          </div>
        )}
        {(!googleLoginEnabled || showPasswordForm) && (
          <form onSubmit={submit} className="login-form">
            <label htmlFor="app-password">Workspace password</label>
            <div className="password-field">
              <LockKeyhole size={17} />
              <input id="app-password" type={showPassword ? 'text' : 'password'} value={password} onChange={e => setPassword(e.target.value)} placeholder="Enter your workspace password" autoComplete="current-password" required />
              <button type="button" className="icon-button" onClick={() => setShowPassword(v => !v)} aria-label={showPassword ? 'Hide password' : 'Show password'}>{showPassword ? <X size={16} /> : <CircleHelp size={16} />}</button>
            </div>
            {error && <div className="inline-error"><AlertCircle size={16} />{error}</div>}
            <button className="primary-button login-button" disabled={busy || !password.trim()}>{busy ? <LoaderCircle className="spin" size={17} /> : <ArrowRight size={17} />}{busy ? 'Signing in…' : 'Open workspace'}</button>
          </form>
        )}
        <div className="login-foot"><ShieldCheck size={15} /> Protected by a server-side session. API keys are never sent to the browser.</div>
      </section>
    </main>
  );
}

function Field({ label, icon: Icon, children, className = '' }) {
  return <label className={`field ${className}`}><span className="field-label">{Icon && <Icon size={14} />}{label}</span>{children}</label>;
}

export default function App() {
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [authenticated, setAuthenticated] = useState(false);
  const [authCapabilities, setAuthCapabilities] = useState({ googleLoginEnabled: false, passwordLoginEnabled: true });
  const [health, setHealth] = useState(null);
  const [sourceText, setSourceText] = useState('');
  const [jobUrl, setJobUrl] = useState('');
  const [fileName, setFileName] = useState('');
  const [previewUrl, setPreviewUrl] = useState('');
  const [visionImage, setVisionImage] = useState('');
  const [driveImage, setDriveImage] = useState('');
  const [imageBusy, setImageBusy] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [extracting, setExtracting] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [saving, setSaving] = useState(false);
  const [showReview, setShowReview] = useState(false);
  const [includeScreenshot, setIncludeScreenshot] = useState(true);
  const [notice, setNotice] = useState(null);
  const [isDragging, setIsDragging] = useState(false);
  const [lastModel, setLastModel] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [showGoogleLogin, setShowGoogleLogin] = useState(false);
  const [copiedRedirect, setCopiedRedirect] = useState(false);
  const fileRef = useRef(null);
  const requestRef = useRef(null);
  const cancelledRef = useRef(false);
  const dragRef = useRef(false);

  const refreshHealth = useCallback(async () => {
    try { const result = await api('/api/health'); setHealth(result); }
    catch (err) { if (err.status === 401) setAuthenticated(false); setHealth(null); }
  }, []);

  useEffect(() => {
    let mounted = true;
    api('/api/auth').then(result => {
      if (!mounted) return;
      setAuthCapabilities({
        googleLoginEnabled: Boolean(result.googleLoginEnabled),
        passwordLoginEnabled: result.passwordLoginEnabled !== false
      });
      if (result.authenticated) { setAuthenticated(true); }
    }).catch(() => {}).finally(() => { if (mounted) setCheckingAuth(false); });
    return () => { mounted = false; };
  }, []);

  useEffect(() => { if (authenticated) refreshHealth(); }, [authenticated, refreshHealth]);
  useEffect(() => {
    if (!extracting) return undefined;
    const start = Date.now();
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [extracting]);

  const readyToSave = Boolean(form.company.trim() && form.position.trim() && health?.sheets && !saving);
  const integrationCount = useMemo(() => health ? [health.groq, health.sheets, health.drive].filter(Boolean).length : 0, [health]);

  async function login(password) {
    await api('/api/auth', { method: 'POST', body: JSON.stringify({ password }) });
    setAuthenticated(true);
    setNotice({ type: 'success', text: 'Workspace unlocked.' });
  }

  async function logout() {
    await api('/api/auth', { method: 'DELETE' }).catch(() => {});
    setAuthenticated(false); setHealth(null); setNotice(null);
  }

  function updateForm(key, value) { setForm(current => ({ ...current, [key]: value })); }

  async function handleFile(file) {
    if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/i.test(file.type)) { setNotice({ type: 'error', text: 'Use a PNG, JPG or WEBP job-post screenshot.' }); return; }
    if (file.size > 8 * 1024 * 1024) { setNotice({ type: 'error', text: 'Choose an image smaller than 8 MB. It will be compressed before upload.' }); return; }
    setImageBusy(true); setNotice({ type: 'info', text: 'Optimizing screenshot on this device…' });
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    const objectUrl = URL.createObjectURL(file);
    setPreviewUrl(objectUrl); setFileName(file.name);
    try {
      const [vision, drive] = await Promise.all([
        compressImage(file, 1280, 0.74, 1_450_000),
        compressImage(file, 1800, 0.82, 2_400_000)
      ]);
      setVisionImage(vision); setDriveImage(drive);
      setNotice({ type: 'success', text: 'Screenshot optimized. It is ready for AI extraction and, when Drive is connected, saving.' });
    } catch (error) {
      setVisionImage(''); setDriveImage('');
      setNotice({ type: 'error', text: error.message });
    } finally { setImageBusy(false); }
  }

  function removeImage() {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(''); setFileName(''); setVisionImage(''); setDriveImage(''); setIsDragging(false);
    if (fileRef.current) fileRef.current.value = '';
  }

  function createInstantDraft() {
    const guessed = guessFields(sourceText, jobUrl);
    setForm(current => ({
      ...current,
      company: guessed.company || current.company,
      position: guessed.position || current.position,
      location: guessed.location || current.location,
      jobUrl,
      jobDetails: `${sourceText ? `ORIGINAL JOB POST TEXT\n\n${sourceText}` : 'MANUAL DRAFT — review the uploaded screenshot or URL and complete all missing facts.'}\n\nInstant draft: AI extraction has not been run. Verify each field against the original posting.`
    }));
    setLastModel('Instant local draft');
    setShowReview(true);
    setNotice({ type: 'success', text: 'Instant draft created locally. No AI request was made. Review the company and role, then save.' });
  }

  async function extractWithGroq() {
    if (imageBusy) return;
    if (!sourceText.trim() && !visionImage && !jobUrl.trim()) {
      setNotice({ type: 'error', text: 'Paste a job description, add a screenshot or enter a public job URL first.' }); return;
    }
    cancelledRef.current = false;
    setExtracting(true); setElapsed(0); setNotice({ type: 'info', text: 'Groq is extracting the job post. You can cancel and keep an instant draft.' });
    const controller = new AbortController();
    requestRef.current = controller;
    const timeout = setTimeout(() => controller.abort(), 53_000);
    try {
      const result = await api('/api/extract', {
        method: 'POST', signal: controller.signal,
        body: JSON.stringify({ jobText: sourceText, jobUrl, imageDataUrl: visionImage })
      });
      const data = result.data;
      setForm(current => ({
        ...current,
        company: data.company || current.company,
        position: data.position || current.position,
        location: data.location || current.location,
        jobUrl: data.jobUrl || jobUrl || current.jobUrl,
        jobDetails: detailsFromExtracted(data, sourceText)
      }));
      setLastModel(`${data.model} · ${(data.processingMs / 1000).toFixed(1)}s`);
      setShowReview(true);
      setNotice({ type: 'success', text: `Extraction completed in ${(data.processingMs / 1000).toFixed(1)} seconds. Check all dates, eligibility and required skills against the source.` });
    } catch (error) {
      if (!cancelledRef.current) {
        const message = error.name === 'AbortError' ? 'Request timed out. Use Instant draft or retry with a smaller screenshot.' : error.message;
        setNotice({ type: 'error', text: message });
      }
    } finally {
      clearTimeout(timeout); requestRef.current = null; setExtracting(false);
    }
  }

  function cancelExtraction() {
    cancelledRef.current = true;
    if (requestRef.current) requestRef.current.abort();
    setExtracting(false);
    createInstantDraft();
  }

  async function saveApplication() {
    if (!form.company.trim() || !form.position.trim()) { setNotice({ type: 'error', text: 'Company and position are required.' }); return; }
    if (!health?.sheets) { setNotice({ type: 'error', text: 'Google Sheets is not connected. Configure the Google integration in Vercel Environment Variables.' }); return; }
    setSaving(true); setNotice({ type: 'info', text: 'Saving application to your Google Sheet…' });
    try {
      const response = await api('/api/save', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          imageDataUrl: includeScreenshot && health?.drive ? driveImage : ''
        })
      });
      setNotice({ type: 'success', text: `${response.message}${response.screenshotUrl ? ' Screenshot saved to your Drive folder.' : ''}` });
    } catch (error) {
      setNotice({ type: 'error', text: error.message });
    } finally { setSaving(false); }
  }

  function resetForm() {
    setSourceText(''); setJobUrl(''); setForm(emptyForm()); setShowReview(false); setLastModel(''); removeImage();
    setNotice({ type: 'info', text: 'Ready for another job post.' });
  }

  if (checkingAuth) return <div className="boot-screen"><div className="boot-spinner" /><span>Opening your workspace…</span></div>;
  if (!authenticated) return <LoginScreen onLogin={login} googleLoginEnabled={authCapabilities.googleLoginEnabled} passwordLoginEnabled={authCapabilities.passwordLoginEnabled} />;

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand"><div className="brand-mark small"><BriefcaseBusiness size={19} /></div><div><strong>Placement Copilot</strong><span>Personal job application workspace</span></div></div>
          <div className="top-actions">
            <div className="integration-summary"><span className="integration-label">CONNECTIONS</span><b>{integrationCount}/3</b></div>
            <button className="quiet-button logout-button" onClick={logout}><LogOut size={16} /><span>Sign out</span></button>
          </div>
        </div>
      </header>

      <main className="page-wrap">
        <section className="page-intro">
          <div><div className="eyebrow">JOB APPLICATION INTAKE</div><h1>Capture a role. <span>Keep moving.</span></h1><p>Upload a screenshot, paste a job description or add a public job URL. Review the extracted details before saving.</p></div>
          <div className="intro-badge"><Sparkles size={17} /><span>Groq-powered extraction</span></div>
        </section>

        <section className="connection-strip">
          <div className="connection-title"><ShieldCheck size={17} /><span>Workspace connections</span></div>
          <div className="connection-items">
            <StatusPill ok={Boolean(health?.groq)} label="Groq AI" />
            <StatusPill ok={Boolean(health?.sheets)} label="Google Sheets" />
            <StatusPill ok={Boolean(health?.drive)} label="Google Drive" />
          </div>
          <div style={{ display: 'flex', gap: '12px', alignItems: 'center' }}>
            <button className="text-link" onClick={() => setShowGoogleLogin(v => !v)}>
              {showGoogleLogin ? 'Back to workspace' : (health?.sheets ? 'Google Login' : 'Connect Google')}
            </button>
            {(!health?.sheets || !health?.groq) && <button className="text-link" onClick={() => setShowAdvanced(v => !v)}>Setup details <ChevronDown size={14} /></button>}
          </div>
        </section>
        {showAdvanced && <div className="setup-note"><strong>Vercel configuration required</strong><p>Set <code>GROQ_API_KEY</code>, <code>GOOGLE_CLIENT_ID</code>, <code>GOOGLE_CLIENT_SECRET</code>, <code>GOOGLE_REFRESH_TOKEN</code>, and <code>GOOGLE_SPREADSHEET_ID</code> in Vercel.{health?.googleError ? ` (${health.googleError})` : ''}</p>{health?.oauthClientReady && !health?.sheets && <p><a href="/api/google-oauth?action=start">Connect Google Account to get your refresh token</a></p>}</div>}

        {showGoogleLogin ? (
          <section className="panel review-panel" style={{ marginTop: 0 }}>
            <div className="review-head">
              <div>
                <div className="step-label"><span>GOOGLE OAUTH</span> ACCOUNT CONNECTION</div>
                <h2>Sign in with Google</h2>
                <p>Connect your Google account to save applications to Google Sheets and upload screenshots to Google Drive.</p>
              </div>
              <button className="quiet-button" onClick={() => setShowGoogleLogin(false)}>Back to workspace</button>
            </div>

            <div className="field-stack" style={{ marginTop: '12px' }}>
              <div className="setup-note" style={{ margin: 0 }}>
                <strong>1. Authorized Redirect URI (Google Cloud Console)</strong>
                <p style={{ marginBottom: '8px' }}>Ensure this exact URL is added under <strong>Google Auth Platform → Clients → Authorized redirect URIs</strong>:</p>
                <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                  <code>{`${window.location.origin}/api/google-oauth`}</code>
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() => {
                      navigator.clipboard?.writeText(`${window.location.origin}/api/google-oauth`);
                      setCopiedRedirect(true);
                      setTimeout(() => setCopiedRedirect(false), 2000);
                    }}
                  >
                    {copiedRedirect ? <Check size={15} /> : <Link2 size={15} />}
                    {copiedRedirect ? 'Copied' : 'Copy URI'}
                  </button>
                </div>
              </div>

              <div className="setup-note" style={{ margin: 0 }}>
                <strong>2. Current Connection Status</strong>
                <p>
                  OAuth Client: <strong>{health?.oauthClientReady ? 'Configured' : 'Missing GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET'}</strong><br />
                  Google Sheets: <strong>{health?.sheets ? 'Connected' : 'Not connected'}</strong><br />
                  Google Drive: <strong>{health?.drive ? 'Connected' : 'Not connected'}</strong>
                </p>
                {health?.googleError && (
                  <div className="inline-error" style={{ marginTop: '8px' }}>
                    <AlertCircle size={16} />
                    <span>{health.googleError}</span>
                  </div>
                )}
              </div>

              {health?.oauthClientReady ? (
                <div className="action-row">
                  <a className="primary-button" href="/api/google-oauth?action=start" style={{ textDecoration: 'none' }}>
                    <ExternalLink size={16} /> Sign in with Google to get Refresh Token
                  </a>
                  <button type="button" className="secondary-button" onClick={refreshHealth}>
                    <RotateCcw size={16} /> Recheck connection
                  </button>
                </div>
              ) : (
                <div className="info-callout warning">
                  <AlertCircle size={16} />
                  <span>Add <code>GOOGLE_CLIENT_ID</code> and <code>GOOGLE_CLIENT_SECRET</code> in Vercel Environment Variables and redeploy before signing in with Google.</span>
                </div>
              )}

              <div className="mini-help">
                <div className="help-icon"><CircleHelp size={17} /></div>
                <div>
                  <strong>If you see “Error 401: invalid_client”</strong>
                  <p>Check <code>GOOGLE_CLIENT_ID</code> in Vercel Environment Variables: re-copy it from Google Cloud Console without extra spaces or newlines, make sure it ends with <code>.apps.googleusercontent.com</code>, and redeploy Vercel.</p>
                </div>
              </div>
            </div>
          </section>
        ) : (
        <>

        <div className="workspace-grid">
          <section className="panel source-panel">
            <div className="panel-head"><div><div className="step-label"><span>01</span> SOURCE</div><h2>Bring in the job post</h2><p>Use one source or combine screenshot and text for better extraction.</p></div><div className="panel-icon"><Upload size={19} /></div></div>

            <div className={`drop-zone ${isDragging ? 'is-dragging' : ''} ${previewUrl ? 'has-image' : ''}`} onDragOver={event => { event.preventDefault(); dragRef.current = true; setIsDragging(true); }} onDragLeave={() => { dragRef.current = false; setIsDragging(false); }} onDrop={event => { event.preventDefault(); dragRef.current = false; setIsDragging(false); handleFile(event.dataTransfer.files?.[0]); }} onClick={event => { if (event.target !== fileRef.current && !previewUrl) fileRef.current?.click(); }} role="button" tabIndex={0} onKeyDown={e => { if ((e.key === 'Enter' || e.key === ' ') && !previewUrl) fileRef.current?.click(); }}>
              <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={event => handleFile(event.target.files?.[0])} />
              {previewUrl ? (
                <div className="image-preview-wrap"><img src={previewUrl} alt="Selected job posting screenshot" /><div className="image-file-meta"><div className="file-icon"><FileImage size={17} /></div><div><strong>{fileName}</strong><span>Optimized on this device</span></div><button className="remove-image" onClick={event => { event.stopPropagation(); removeImage(); }} aria-label="Remove image"><X size={16} /></button></div></div>
              ) : (
                <div className="drop-content"><div className="drop-icon"><ImagePlus size={23} /></div><div><strong>Drop a job-post screenshot here</strong><span>or click to browse · PNG, JPG or WEBP · up to 8 MB</span></div><span className="browse-button">Choose image</span></div>
              )}
            </div>
            {imageBusy && <div className="compression-line"><LoaderCircle size={14} className="spin" /> Optimizing screenshot locally…</div>}

            <div className="field-stack">
              <Field label="JOB DESCRIPTION / POST TEXT" icon={FileText}>
                <textarea className="textarea" rows="7" maxLength={14000} placeholder={'Paste the full job description here…\n\nExample: SDE I Intern, Amazon University Talent Acquisition\nJob ID: 10508052\nBengaluru, India'} value={sourceText} onChange={e => setSourceText(e.target.value)} />
                <div className="input-foot"><span>Paste content from LinkedIn, company careers or Naukri.</span><span>{sourceText.length.toLocaleString()}/14,000</span></div>
              </Field>
              <Field label="PUBLIC JOB POST URL" icon={Link2}>
                <input className="input" type="url" placeholder="https://careers.company.com/jobs/…" value={jobUrl} onChange={e => setJobUrl(e.target.value)} />
                <div className="input-foot"><span>Login-protected pages may need pasted text or a screenshot.</span></div>
              </Field>
            </div>

            <div className="action-row">
              <button className="secondary-button" onClick={createInstantDraft} disabled={imageBusy || extracting}><Zap size={16} /> Instant draft</button>
              <button className="primary-button" onClick={extractWithGroq} disabled={imageBusy || extracting || !health?.groq}><Sparkles size={16} /> {extracting ? 'Extracting…' : 'Extract with Groq'}{!health?.groq && <span className="button-subtle">Not connected</span>}</button>
            </div>
            {extracting && <div className="progress-card"><div className="progress-top"><div><LoaderCircle size={16} className="spin" /><strong>Reading your job post</strong></div><span>{elapsed}s</span></div><div className="progress-track"><i /></div><p>{visionImage ? 'Vision model is reading the screenshot and checking the accompanying text.' : 'Text model is extracting the role, skills and eligibility details.'}</p><button className="text-link" onClick={cancelExtraction}>Cancel and use instant draft</button></div>}
            {!health?.groq && <div className="info-callout"><AlertCircle size={16} /><span>Groq is not configured. Instant draft still works; add <code>GROQ_API_KEY</code> in Vercel to enable AI extraction.</span></div>}
          </section>

          <aside className="side-column">
            <section className="panel how-panel"><div className="step-label"><span>HOW IT WORKS</span></div><h3>Three steps to a clean application record.</h3><div className="how-steps"><div className="how-step"><div className="how-icon blue"><Upload size={17} /></div><div><strong>1. Add the source</strong><p>Use a screenshot, pasted text or a public URL.</p></div></div><div className="how-step"><div className="how-icon violet"><ScanSearch size={17} /></div><div><strong>2. Extract and review</strong><p>AI fills available facts. Missing details stay blank.</p></div></div><div className="how-step"><div className="how-icon green"><ClipboardCheck size={17} /></div><div><strong>3. Save to your tracker</strong><p>Confirm the details and add a row to Applications.</p></div></div></div></section>
            <section className="panel privacy-panel"><div className="privacy-head"><ShieldCheck size={18} /><strong>Private by design</strong></div><ul><li>Groq key stays on the Vercel server.</li><li>Sign-in uses an HTTP-only session cookie.</li><li>Screenshot uploads go to your configured Drive folder.</li><li>Nothing is added to the tracker until you confirm.</li></ul></section>
            <section className="mini-help"><div className="help-icon"><CircleHelp size={17} /></div><div><strong>AI is an assistant, not the source of truth.</strong><p>Verify graduation year, branch, CGPA, experience and application deadlines against the original job post.</p></div></section>
          </aside>
        </div>

        {showReview && <section className="panel review-panel" id="review-panel">
          <div className="review-head"><div><div className="step-label"><span>02</span> REVIEW DETAILS</div><h2>Check before saving</h2><p>Edit any field. Unknown facts should remain blank rather than guessed.</p></div><div className="review-model"><Sparkles size={14} />{lastModel || 'Manual review'}</div></div>
          <div className="form-grid">
            <Field label="COMPANY" icon={Building2}><input className="input" value={form.company} onChange={e => updateForm('company', e.target.value)} placeholder="Company name" /></Field>
            <Field label="POSITION" icon={BriefcaseBusiness}><input className="input" value={form.position} onChange={e => updateForm('position', e.target.value)} placeholder="Job title" /></Field>
            <Field label="LOCATION" icon={MapPin}><input className="input" value={form.location} onChange={e => updateForm('location', e.target.value)} placeholder="City, state or remote" /></Field>
            <Field label="JOB LINK" icon={Link2}><input className="input" value={form.jobUrl} onChange={e => updateForm('jobUrl', e.target.value)} placeholder="https://…" /></Field>
            <Field label="DATE APPLIED" icon={CalendarDays}><input className="input" type="date" value={form.dateApplied} onChange={e => updateForm('dateApplied', e.target.value)} disabled={form.stage === 'To Apply'} /></Field>
            <Field label="APPLICATION STAGE" icon={ClipboardCheck}><select className="input" value={form.stage} onChange={e => updateForm('stage', e.target.value)}>{STAGES.map(stage => <option key={stage}>{stage}</option>)}</select></Field>
            <Field label="NEXT ACTION / DATE" icon={CalendarDays} className="field-span"><input className="input" value={form.nextAction} onChange={e => updateForm('nextAction', e.target.value)} placeholder="Example: Complete OA by 02-Dec-2026" /></Field>
            <Field label="NOTES" className="field-span"><textarea className="textarea compact" rows="2" value={form.notes} onChange={e => updateForm('notes', e.target.value)} placeholder="Referral, recruiter contact, preparation notes…" /></Field>
            <Field label="EXTRACTED JOB DETAILS" className="field-span"><textarea className="textarea details-area" rows="11" value={form.jobDetails} onChange={e => updateForm('jobDetails', e.target.value)} placeholder="AI-extracted eligibility, skills, responsibilities, job ID and summary appear here." /></Field>
          </div>
          {previewUrl && <label className={`attach-option ${health?.drive ? '' : 'disabled'}`}><input type="checkbox" checked={includeScreenshot && Boolean(health?.drive)} disabled={!health?.drive} onChange={e => setIncludeScreenshot(e.target.checked)} /><span><strong>Attach optimized job-post screenshot to Google Drive</strong><small>{health?.drive ? 'A private Drive link will be added to the Source screenshot column.' : 'Google Drive is not connected. The record can still be saved without the screenshot.'}</small></span><CloudUpload size={18} /></label>}
          <div className="save-row"><button className="quiet-button" onClick={resetForm}><RotateCcw size={15} /> Clear form</button><button className="primary-button save-button" disabled={!readyToSave} onClick={saveApplication}>{saving ? <LoaderCircle className="spin" size={17} /> : <Save size={17} />}{saving ? 'Saving to Google Sheets…' : 'Confirm and add to Applications'}{!health?.sheets && <span className="button-subtle">Sheets not connected</span>}</button></div>
          {!health?.sheets && <div className="info-callout warning"><AlertCircle size={16} /><span>To enable saving, configure <code>GOOGLE_CLIENT_ID</code>, <code>GOOGLE_CLIENT_SECRET</code>, <code>GOOGLE_REFRESH_TOKEN</code>, and <code>GOOGLE_SPREADSHEET_ID</code> in Vercel.{health?.googleError ? ` Error: ${health.googleError}` : ''}{health?.oauthClientReady && <> <a href="/api/google-oauth?action=start">Get refresh token</a></>}</span></div>}
        </section>}
        </>
        )}

        {notice && <div className={`toast ${notice.type}`} role="status"><span className="toast-icon">{notice.type === 'success' ? <CheckCircle2 size={18} /> : notice.type === 'error' ? <AlertCircle size={18} /> : <Cloud size={18} />}</span><span>{notice.text}</span><button onClick={() => setNotice(null)} aria-label="Dismiss notification"><X size={16} /></button></div>}
        <footer className="page-footer"><span>PLACEMENT COPILOT · PERSONAL USE</span><span>Groq inference · Google Sheets tracker · Vercel Functions</span></footer>
      </main>
    </div>
  );
}
