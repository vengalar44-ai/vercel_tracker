export async function api(path, options = {}) {
  const response = await fetch(path, {
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(payload.error || `Request failed (${response.status}).`);
    error.status = response.status;
    throw error;
  }
  return payload;
}

export function localDateValue() {
  const now = new Date();
  const offset = now.getTimezoneOffset();
  return new Date(now.getTime() - offset * 60_000).toISOString().slice(0, 10);
}

export async function compressImage(file, maxEdge, quality, maxBytes) {
  const image = new Image();
  const sourceUrl = URL.createObjectURL(file);
  try {
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error('This image could not be read. Try a PNG or JPG screenshot.'));
      image.src = sourceUrl;
    });
    const scale = Math.min(1, maxEdge / Math.max(image.naturalWidth, image.naturalHeight));
    let width = Math.max(1, Math.round(image.naturalWidth * scale));
    let height = Math.max(1, Math.round(image.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error('Image compression is not available in this browser.');
    let blob;
    for (let pass = 0; pass < 6; pass += 1) {
      canvas.width = width;
      canvas.height = height;
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, width, height);
      context.drawImage(image, 0, 0, width, height);
      const q = Math.max(0.52, quality - pass * 0.055);
      blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', q));
      if (blob && blob.size <= maxBytes) break;
      width = Math.round(width * 0.88);
      height = Math.round(height * 0.88);
    }
    if (!blob || blob.size > maxBytes) throw new Error('Could not compress this image below the upload limit. Crop the screenshot and try again.');
    return await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('Could not prepare the screenshot for upload.'));
      reader.readAsDataURL(blob);
    });
  } finally {
    URL.revokeObjectURL(sourceUrl);
  }
}

export function guessFields(text, url = '') {
  const lines = String(text || '').split(/\r?\n/).map(v => v.trim()).filter(Boolean);
  const knownCompanies = [
    'Amazon', 'Microsoft', 'Google', 'Adobe', 'Atlassian', 'Salesforce', 'Walmart',
    'Flipkart', 'Uber', 'Oracle', 'ServiceNow', 'Cisco', 'Deloitte', 'Accenture',
    'Infosys', 'TCS', 'Wipro', 'Zoho', 'Swiggy', 'PhonePe', 'Paytm', 'Qualcomm'
  ];
  let company = knownCompanies.find(name => new RegExp(`(^|[^a-z0-9])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`, 'i').test(text || '')) || '';
  if (!company && url) {
    try {
      const host = new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).hostname.replace(/^www\./, '');
      const brand = host.split('.')[0].replace(/[-_]/g, ' ');
      if (brand) company = brand.replace(/\b\w/g, c => c.toUpperCase());
    } catch { /* ignore malformed URL in instant draft */ }
  }
  const role = /\b(SDE\s*(?:I|II|III|1|2|3)?(?:\s+Intern)?|Software\s+(?:Development|Engineer|Engineering)\s+(?:Intern|Engineer|I|II|Graduate)|Software\s+Engineer(?:\s+Intern)?|Backend\s+(?:Software\s+)?Engineer|Frontend\s+(?:Software\s+)?Engineer|Full[- ]Stack\s+(?:Developer|Engineer)|Graduate\s+Engineer|Associate\s+Software\s+Engineer|Developer\s+Intern|Graduate\s+Trainee)\b/i;
  let position = '';
  for (const line of lines) {
    const match = line.match(role);
    if (match) { position = match[0].replace(/\s+/g, ' ').trim(); break; }
  }
  if (!position) position = lines.find(line => line.length < 100 && /intern|engineer|developer|analyst|trainee|graduate/i.test(line)) || '';
  const locationLine = lines.find(line => /\b(Hyderabad|Bengaluru|Bangalore|Chennai|Pune|Gurugram|Gurgaon|Noida|Mumbai|Delhi|Kolkata|Vijayawada|Remote|India|IND)\b/i.test(line) && line.length < 150) || '';
  return { company, position, location: locationLine };
}

export function detailsFromExtracted(data, originalText = '') {
  const pairs = [
    ['Employment type', data.employmentType], ['Work mode', data.workMode],
    ['Experience requirement', data.experienceRequirement],
    ['Education / graduation eligibility', data.educationAndGraduationEligibility],
    ['Required skills', data.requiredSkills], ['Preferred skills', data.preferredSkills],
    ['Responsibilities', data.responsibilities], ['Compensation', data.compensation],
    ['Job ID', data.jobId], ['Application deadline', data.applicationDeadline],
    ['Job summary', data.jobSummary]
  ];
  const details = pairs.map(([label, value]) => `${label}: ${value || 'Not stated in source'}`).join('\n\n');
  return `${details}${originalText ? `\n\n--- ORIGINAL JOB POST ---\n${originalText}` : ''}`;
}
