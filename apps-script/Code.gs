/**
 * Boreal PJHA – email sender (Google Apps Script web app)
 *
 * The PJHA form makes the PDF on the phone and posts it here.
 * This script emails it from the Google account it is deployed under.
 *
 * Who gets the email is decided HERE, not in the form, so you can change
 * recipients without touching the website. After editing, use
 * Deploy > Manage deployments > (pencil) > Version: New version > Deploy
 * so the change goes live at the same URL.
 */

// Always emailed. Testing: just you. Later: add or switch to 'pdsafety@bonnettsenergy.com'.
const SEND_TO = ['jlaberge@bonnettsenergy.com'];

// Unit and client copies (unit only when the form box is ticked).
const SEND_TO_UNIT = true;    // true = also email the unit when the form's "send to unit" box is ticked
const SEND_TO_CLIENT = true;  // true = also email the client address entered on the form

const FROM_NAME = 'Boreal PJHA Form';

function doPost(e) {
  try {
    const d = JSON.parse(e.postData.contents);
    if (!d.pdf || !d.filename) throw new Error('No PDF was received');
    if (d.pdf.length > 20 * 1024 * 1024) throw new Error('PDF is too large');

    const isEmail = s => /^[^@\s,;]+@[^@\s,;]+\.[^@\s,;]+$/.test(String(s || ''));
    const to = SEND_TO.slice();
    if (SEND_TO_UNIT && isEmail(d.unitEmail) && /@bonnettsenergy\.com$/i.test(d.unitEmail)) to.push(d.unitEmail);
    if (SEND_TO_CLIENT && isEmail(d.clientEmail)) to.push(d.clientEmail);

    const name = String(d.filename).replace(/[^\w.\- ]+/g, '_').slice(0, 120);
    const pdf = Utilities.newBlob(Utilities.base64Decode(d.pdf), MimeType.PDF, name);

    GmailApp.sendEmail(
      to.join(','),
      String(d.subject || 'PJHA').slice(0, 200),
      String(d.body || 'PJHA attached.').slice(0, 20000),
      { attachments: [pdf], name: FROM_NAME }
    );
    return json({ ok: true, sentTo: to });
  } catch (err) {
    return json({ ok: false, error: String(err && err.message || err) });
  }
}

// Lets you open the URL in a browser to check it's running.
function doGet() {
  return json({ ok: true, message: 'PJHA email sender is running' });
}

function json(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
