import {
  createOptimizedPicture, decorateIcons, getMetadata, loadCSS,
} from '../../scripts/aem.js';
import {
  captchaLoader, captchaRequired, resolveApiBase, callApi,
} from '../../scripts/utils/web-api.js';
import { fetchPlaceholders } from '../../scripts/utils/common.js';
import { markReferral } from '../../scripts/utils/referral.js';
import { getAttribution } from '../../scripts/utils/attribution.js';
import {
  dataLayerPush, interaction, componentOf, key as dlKey, token, REGISTER_ID,
} from '../../scripts/utils/datalayer.js';

const OTP_LENGTH = 6;
const DIAL_CODE = '+91'; // India only; the service rejects any other code

// Indian PIN code: 6 digits, never starting with 0
const PINCODE_RE = /^[1-9]\d{5}$/;
const PINCODE_LENGTH = 6;
const MOBILE_RE = /^[6-9]\d{9}$/;
// as the Reserve Now form (reserve-flow.js): a local part (no leading or doubled dots), @, then
// domain labels and a letters-only ending of 2 or more (test@test.123 is refused)
const EMAIL_RE = /^(?!\.)(?!.*\.\.)([A-Z0-9_'+.-]*)[A-Z0-9_+-]@([A-Z0-9][A-Z0-9-]*\.)+[A-Z]{2,}$/i;
// names: at least this many letters (a space doesn't count), as the Reserve Now form
const NAME_MIN = 2;

const FIRST_NAME_RE = /^\p{L}[\p{L}\p{M}]*( \p{L}[\p{L}\p{M}]*)?$/u;
const LAST_NAME_RE = /^\p{L}[\p{L}\p{M}]*$/u;
const NAME_MAX = '50';
const cleanName = (v) => v
  .replace(/[^\p{L}\p{M} ]/gu, '')
  .replace(/(^| )\p{M}+/gu, '$1')
  .replace(/ {2,}/g, ' ')
  .replace(/^ /, '');
const cleanFirstName = (v) => {
  const name = cleanName(v);
  const space = name.indexOf(' ');
  return space < 0 ? name : `${name.slice(0, space + 1)}${name.slice(space + 1).replace(/ /g, '')}`;
};
const cleanLastName = (v) => cleanName(v).replace(/ /g, '');
// a mobile number as typed or pasted: digits, a pasted +91 / 91 dropped, from the first 6-9, at
// most 10
const cleanMobile = (v) => {
  let digits = v.replace(/\D/g, '');
  if (digits.length > 10 && digits.startsWith('91')) digits = digits.slice(2);
  return digits.replace(/^[0-5]+/, '').slice(0, 10);
};

const TLD_MAX = 20;

const UTM_PARAMS = {
  source: 'utm_source',
  medium: 'utm_medium',
  campaign: 'utm_campaign',
  term: 'utm_term',
  content: 'utm_content',
  gclid: 'gclid',
  fbclid: 'fbclid',
};

// the lead API's name for each attribution value, sent flat in the lead (utmSource …)
const UTM_LEAD_KEYS = {
  source: 'utmSource',
  medium: 'utmMedium',
  campaign: 'utmCampaign',
  term: 'utmTerm',
  content: 'utmContent',
  gclid: 'gclId',
  fbclid: 'fbclId',
};

// the lead's formType; the Booking style (dealer microsite) sends its own
// (register-form-booking.js)
const FORM_TYPE = 'Register Form';

const LOCKOUT = {
  at: 'boxes', msg: 'Too many incorrect attempts.', retry: 1, noResend: 1, lockout: 1,
};

const ERRORS = {
  INVALID_PHONE: { at: 'mobile', msg: 'Enter a valid 10-digit mobile number.' },
  INVALID_PAYLOAD: { at: 'form', msg: 'Please check your details and try again.' },
  CAPTCHA_FAILED: { at: 'form', msg: 'We could not verify your request. Please try again.' },
  ORIGIN_REJECTED: { at: 'form', msg: 'This request is not permitted from here. Please try again later.' },
  RESEND_TOO_SOON: { at: 'otp', msg: 'Please wait before requesting another code.' },
  PHONE_RATE_LIMITED: { at: 'form', msg: 'Too many codes requested for this number. Please try later.' },
  IP_RATE_LIMITED: { at: 'form', msg: 'Too many requests just now. Please try later.' },
  LOCKED: LOCKOUT,
  TOO_MANY_ATTEMPTS: LOCKOUT,
  INVALID_CODE: { at: 'boxes', msg: 'Please enter correct OTP.' },
  CODE_EXPIRED: { at: 'boxes', msg: 'That code has expired. Request a new one.', allowResend: 1 },
  TOKEN_INVALID: { at: 'form', msg: 'Please verify your number again.', screen: 'fields' },
  TOKEN_EXPIRED: { at: 'form', msg: 'Your verification expired. Please start again.', screen: 'fields' },
  TOKEN_ALREADY_USED: { at: 'form', msg: 'This registration has already been submitted.' },
  PHONE_MISMATCH: { at: 'form', msg: 'Please verify your number again.', screen: 'fields' },
  SMS_DISPATCH_FAILED: { at: 'form', msg: 'We could not send the code just now. Please try again.' },
  // the token is consumed before the lead call, so a failure means verifying again
  LEAD_UPSTREAM_ERROR: { at: 'form', msg: 'We could not complete your registration. Please try again.', screen: 'fields' },
  INTERNAL_ERROR: { at: 'form', msg: 'Something went wrong. Please try again.' },
  NETWORK: { at: 'form', msg: 'Check your connection and try again.' },
};

// analytics error codes; unmapped otp-send codes report 'otp-send-failed'
const OTP_SEND_ERROR_CODES = {
  CAPTCHA_FAILED: 'captcha-failed',
  INVALID_PHONE: 'mobile-invalid-format',
  INVALID_PAYLOAD: 'invalid-payload',
  PHONE_RATE_LIMITED: 'phone-rate-limited',
  IP_RATE_LIMITED: 'ip-rate-limited',
  RESEND_TOO_SOON: 'resend-too-soon',
  SMS_DISPATCH_FAILED: 'sms-dispatch-failed',
  INTERNAL_ERROR: 'internal-error',
  NETWORK: 'network-error',
};

const OTP_VERIFY_ERROR_CODES = {
  INVALID_CODE: 'otp-invalid-code',
  CODE_EXPIRED: 'otp-expired',
  TOO_MANY_ATTEMPTS: 'otp-too-many-attempts',
  LOCKED: 'otp-locked',
  TOKEN_INVALID: 'token-invalid',
  TOKEN_EXPIRED: 'token-invalid',
  PHONE_MISMATCH: 'phone-mismatch',
};

const DEFAULT_CONSENT_TEXT = 'I agree to JSW Motors storing my details and contacting me about the launch, reservations and related updates over email, SMS, WhatsApp and phone, as in the ';
const DEFAULT_CONSENT_LINK_HREF = '#privacy';
const DEFAULT_CONSENT_LINK_TEXT = 'Privacy Notice.';

// SHA-256 hex for the hashed email/phone Salesforce matches on. Inputs must be
// normalised exactly as sent: email lowercased and trimmed, phone as 10 bare digits.
async function sha256Hex(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Builds elements without innerHTML, so authored strings are never parsed as markup.
// true renders an empty attribute; false/null/undefined skip it.
function createEl(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  Object.entries(attrs).forEach(([key, value]) => {
    if (value === false || value == null) return;
    node.setAttribute(key, value === true ? '' : value);
  });
  node.append(...children.filter((child) => child != null));
  return node;
}

// empty means required (the default)
const isRequired = (val) => {
  if (val == null || val === '') return true;
  return ['true', '1', 'yes'].includes(String(val).trim().toLowerCase());
};

// Same-origin only (root-relative, or http(s) on this origin), so authored content
// can't make the redirect an XSS / open-redirect sink
const isSafeRedirect = (url) => {
  if (!url || url.startsWith('//')) return false;
  if (url.startsWith('/')) return true;
  try {
    const parsed = new URL(url, window.location.origin);
    return ['http:', 'https:'].includes(parsed.protocol) && parsed.origin === window.location.origin;
  } catch {
    return false;
  }
};

// cuts the domain suffix after the last dot to TLD_MAX characters
const capTld = (value) => {
  const at = value.lastIndexOf('@');
  if (at === -1) return value;
  const dot = value.slice(at + 1).lastIndexOf('.');
  if (dot === -1) return value;
  return value.slice(0, at + dot + 2 + TLD_MAX);
};

/**
 * @param {Element} block
 */
export default async function decorate(block) {
  // Booking style: its steps load alongside the placeholders (register-form-booking.js)
  const booking = block.classList.contains('booking');
  // dealer form: it grows with its content and scrolls with the page, not inside itself, on
  // every screen, so its section leaves the snap (set before section snap starts;
  // register-form.css), and a swipe rests on its edges before moving on, so it's seen in full
  // (data-snap-rest)
  const section = block.closest('.section');
  if (booking && section && !document.querySelector('[data-aue-resource]')) {
    section.classList.add('no-snap');
    section.dataset.snapRest = '';
  }
  const bookingModule = booking ? Promise.all([
    loadCSS(`${window.hlx.codeBasePath}/blocks/register-form/register-form-booking.css`),
    import('./register-form-booking.js'),
  ]).then(([, mod]) => mod.default) : null;
  const placeholders = await fetchPlaceholders();
  const ph = (key, fallback) => placeholders[key] || fallback;
  // placeholder text gets a trailing * only when the field is required
  const starred = (key, fallback, required) => `${ph(key, fallback).replace(/\*$/, '')}${required ? '*' : ''}`;

  // anchor for in-page links (e.g. a hero CTA to #register); first form only
  if (!document.getElementById(REGISTER_ID)) block.id = REGISTER_ID;

  // Vertical keys belong to the form: keep them from section snap's window keydown,
  // and outside a text field stop them scrolling too
  block.addEventListener('keydown', (e) => {
    if (!['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown'].includes(e.key)) return;
    e.stopPropagation();
    if (!e.target.closest('input:not([type="checkbox"]), textarea')) e.preventDefault();
  });

  // Booking: its own fields come after the Thank-you Page Link (6th row on): the Request Sent
  // pop-up's text, the map's pop-up name and address; they are not fields of the form, so they
  // are set aside for the style
  const bookingRows = booking ? [...block.children].slice(5) : [];
  bookingRows.forEach((row) => row.remove());
  const [requestSentRow, mapNameRow, mapAddressRow, mapCoordsRow, ...wayfindRows] = bookingRows;
  const rowText = (row) => row?.textContent.trim() || '';

  let picture = null;
  let heading = null;
  let intro = null;
  let redirectFromField = '';
  const textRows = [];
  // every paragraph of a text row (the consent takes a second one, typed after Enter)
  const rowParas = new Map();

  [...block.children].forEach((row) => {
    const img = row.querySelector('img');
    const h = row.querySelector('h1, h2, h3');
    const link = row.querySelector('a[href]');
    // The "Thank-you Page Link" row is just a link; a consent row with a link has more text
    if (link && !h && !img && row.textContent.trim() === link.textContent.trim()) {
      redirectFromField = link.getAttribute('href') || '';
    } else if (img) {
      // createOptimizedPicture keeps only the path: for this site's own raster images only.
      // As the Reserve flow's car: 1200px wide from 900px (the half-screen photo; 750 there
      // was upscaled and blurred), 750 below
      const { origin, pathname } = new URL(img.src, window.location.href);
      picture = origin === window.location.origin && !/\.svg$/i.test(pathname)
        ? createOptimizedPicture(img.src, img.alt || '', false, [
          { media: '(min-width: 900px)', width: '1200' }, { width: '750' },
        ])
        : img.closest('picture') || img;
    } else if (h) {
      // "Heading & Intro" cell: a heading (normalised to <h2>) and an intro <p>
      if (h.tagName === 'H2') {
        heading = h;
      } else {
        heading = document.createElement('h2');
        heading.append(...h.childNodes);
      }
      heading.classList.add('heading');
      intro = row.querySelector('p');
    } else {
      // blank rows kept too, so the fallback order below doesn't shift
      // innermost paragraphs: in the editor the field's own wrapper gets wrapped in a <p> too
      const paras = [...row.querySelectorAll('p')].filter((p) => !p.querySelector('p'));
      const first = paras[0] || row;
      textRows.push(first);
      rowParas.set(first, paras.length ? paras : [row]);
    }
  });

  const isFirstNameRequired = isRequired(placeholders.registerFormRequireFirstName);
  // the messages as the Reserve Now form's (authored placeholders still take precedence)
  const firstNameRequired = ph('registerFormFirstNameRequired', 'Enter your first name');
  const firstNameInvalid = ph('registerFormFirstNameInvalid', 'Use letters only, with at most one space');
  const firstNameTooShort = ph('registerFormFirstNameTooShort', 'First name must be at least 2 letters');
  const nameTooLong = ph('registerFormNameTooLong', `Use at most ${NAME_MAX} characters`);
  const firstNamePlaceholder = starred('registerFormFirstName', 'First Name', isFirstNameRequired);

  const isLastNameRequired = isRequired(placeholders.registerFormRequireLastName);
  const lastNameRequired = ph('registerFormLastNameRequired', 'Enter your last name');
  const lastNameInvalid = ph('registerFormLastNameInvalid', 'Use letters only, no spaces');
  const lastNameTooShort = ph('registerFormLastNameTooShort', 'Last name must be at least 2 letters');
  const lastNamePlaceholder = starred('registerFormLastName', 'Last Name', isLastNameRequired);

  // required on every style, as on the Reserve Now form (placeholder registerFormRequireEmail)
  const isEmailRequired = isRequired(placeholders.registerFormRequireEmail);
  const emailRequired = ph('registerFormEmailRequired', 'Enter a valid email');
  const emailInvalid = ph('registerFormEmailInvalid', 'Enter a valid email');
  const emailPlaceholder = starred('registerFormEmail', 'Email Address', isEmailRequired);

  const isPincodeRequired = isRequired(placeholders.registerFormRequirePincode);
  const pincodeRequired = ph('registerFormPincodeRequired', 'Enter a valid 6-digit pincode');
  const pincodeInvalid = ph('registerFormPincodeInvalid', 'Enter a valid 6-digit pincode');
  const pincodePlaceholder = starred('registerFormPincode', 'Pincode', isPincodeRequired);

  const mobilePlaceholder = ph('registerFormMobile', 'Mobile Number*');
  const mobileRequired = ph('registerFormMobileRequired', 'Enter a valid 10-digit mobile number starting with 6, 7, 8 or 9');
  const mobileInvalid = ph('registerFormMobileInvalid', 'Enter a valid 10-digit mobile number starting with 6, 7, 8 or 9');
  const consentMessages = {
    consent: ph('registerFormConsentRequired', 'Please accept the Terms & Conditions to continue'),
    marketingConsent: ph('registerFormMarketingConsentRequired', 'Please accept to continue'),
  };

  // thank-you page: authored field first, then the placeholder; replaces the success screen
  const rawRedirect = (redirectFromField || placeholders.registerFormRedirectUrl || '').trim();
  const redirectUrl = isSafeRedirect(rawRedirect) ? rawRedirect : '';

  // Consent vs notice by content, not position (authored order has drifted before):
  // the consent row carries the Privacy Notice link, the notice is plain prose
  const hasLink = (r) => rowParas.get(r).some((p) => p.querySelector('a[href]'));
  const withLink = textRows.filter(hasLink);
  let consentRow = null;
  let notice = null;
  if (withLink.length === 1) {
    [consentRow] = withLink;
    [notice = null] = textRows.filter((r) => !hasLink(r));
  } else {
    [consentRow = null, notice = null] = textRows; // model order: consent, then notice
  }
  // the authored nodes keep the Privacy Notice <a> as a real link
  const consentNodes = consentRow && consentRow.textContent.trim()
    ? [...consentRow.childNodes]
    : [
      document.createTextNode(DEFAULT_CONSENT_TEXT),
      createEl('a', { href: DEFAULT_CONSENT_LINK_HREF }, DEFAULT_CONSENT_LINK_TEXT),
    ];
  // the second consent (marketing): the next paragraph; any after it join it, line by line
  const marketingNodes = (consentRow ? rowParas.get(consentRow).slice(1) : [])
    .filter((p) => p.textContent.trim())
    .flatMap((p, i) => (i ? [document.createElement('br'), ...p.childNodes] : [...p.childNodes]));

  const media = createEl('div', { class: 'media' }, picture);
  const body = createEl('div', { class: 'content' });

  // Get OTP / Resend / Submit have no data-cta: they're tracked as form events
  const backText = ph('registerFormBack', 'Back');
  const back = createEl(
    'button',
    {
      type: 'button', class: 'back', 'data-action': 'back', 'data-cta': dlKey('register-form', backText, 'back'),
    },
    createEl('span', { class: 'back-chevron', 'aria-hidden': 'true' }),
    backText,
  );
  body.append(back);
  if (heading) body.append(heading);
  if (intro) {
    intro.classList.add('intro');
    body.append(intro);
  }

  const formId = 'register-form';

  // labelled text field: hidden <label>, input with floating label, error text
  const buildField = (name, {
    type = 'text', placeholder, label, required = true, errorMsg, ...inputAttrs
  }) => createEl(
    'div',
    { class: 'field' },
    createEl('label', { class: 'sr', for: `${formId}-${name}` }, label),
    createEl(
      'span',
      { class: 'input-wrap' },
      createEl('input', {
        class: 'input', id: `${formId}-${name}`, type, name, placeholder, ...inputAttrs, required,
      }),
      createEl('span', { class: 'float', 'aria-hidden': 'true' }, placeholder),
    ),
    createEl('p', { class: 'error', 'data-for': name, id: `${formId}-${name}-error` }, errorMsg),
  );

  const namesRow = createEl(
    'div',
    { class: 'row names' },
    buildField('firstname', {
      label: ph('registerFormFirstNameLabel', 'First name'),
      placeholder: firstNamePlaceholder,
      required: isFirstNameRequired,
      errorMsg: firstNameRequired,
      autocomplete: 'given-name',
      maxlength: NAME_MAX,
    }),
    buildField('lastname', {
      label: ph('registerFormLastNameLabel', 'Last name'),
      placeholder: lastNamePlaceholder,
      required: isLastNameRequired,
      errorMsg: lastNameRequired,
      autocomplete: 'family-name',
      maxlength: NAME_MAX,
    }),
  );

  const emailField = buildField('email', {
    type: 'email',
    label: ph('registerFormEmailLabel', 'Email address'),
    placeholder: emailPlaceholder,
    required: isEmailRequired,
    errorMsg: emailRequired,
    autocomplete: 'email',
    inputmode: 'email',
    // stops phone keyboards "correcting" the address (e.g. .co.in to .com)
    autocorrect: 'off',
    autocapitalize: 'off',
    spellcheck: 'false',
  });

  // No maxlength: it would cut a pasted "560 001" before the input filter strips the space
  const pincodeField = buildField('pincode', {
    label: ph('registerFormPincodeLabel', 'Pincode'),
    placeholder: pincodePlaceholder,
    required: isPincodeRequired,
    errorMsg: pincodeRequired,
    autocomplete: 'postal-code',
    inputmode: 'numeric',
  });

  // country code and mobile share one row
  const mobileField = createEl(
    'div',
    { class: 'field' },
    createEl(
      'div',
      { class: 'row' },
      createEl(
        'span',
        { class: 'input code' },
        createEl('span', { class: 'sr' }, `${ph('registerFormCountryCode', 'Country code')} `),
        DIAL_CODE,
      ),
      createEl('label', { class: 'sr', for: `${formId}-mobile` }, ph('registerFormMobileLabel', 'Mobile number')),
      createEl(
        'span',
        { class: 'input-wrap' },
        createEl('input', {
          class: 'input',
          id: `${formId}-mobile`,
          type: 'tel',
          name: 'mobile',
          placeholder: mobilePlaceholder,
          autocomplete: 'tel',
          inputmode: 'numeric',
          // no maxlength: a pasted "+91 98765 43210" is trimmed to its 10 digits as it comes in
          required: true,
        }),
        createEl('span', { class: 'float', 'aria-hidden': 'true' }, mobilePlaceholder),
      ),
    ),
    createEl('p', { class: 'error', 'data-for': 'mobile', id: `${formId}-mobile-error` }, mobileRequired),
  );

  // a required checkbox with its text and error line
  const buildConsent = (name, nodes) => createEl(
    'div',
    { class: 'field' },
    createEl(
      'label',
      { class: 'consent', for: `${formId}-${name}` },
      createEl('input', {
        class: 'consent-check', id: `${formId}-${name}`, type: 'checkbox', name, required: true,
      }),
      createEl('span', { class: 'consent-text' }, ...nodes),
    ),
    createEl('p', { class: 'error', 'data-for': name, id: `${formId}-${name}-error` }, consentMessages[name]),
  );
  const consentField = buildConsent('consent', consentNodes);
  const marketingField = marketingNodes.length ? buildConsent('marketingConsent', marketingNodes) : null;

  const fieldsScreen = createEl(
    'div',
    { class: 'fields', 'data-screen': 'fields' },
    namesRow,
    emailField,
    pincodeField,
    mobileField,
    consentField,
    marketingField,
    createEl('button', { class: 'submit', type: 'submit', 'data-action': 'get-otp' }, ph('registerFormGetOtp', 'Get OTP')),
    createEl('p', {
      class: 'status', role: 'status', 'aria-live': 'polite', 'data-status': 'fields',
    }),
  );

  const otpBoxEls = Array.from({ length: OTP_LENGTH }, (_, i) => createEl('input', {
    class: 'otp-box',
    type: 'text',
    inputmode: 'numeric',
    // room for the whole code (not 1): maxlength would clip an autofilled code
    // before fillFrom() can spread it
    maxlength: String(OTP_LENGTH),
    'aria-label': `Digit ${i + 1} of ${OTP_LENGTH}`,
    placeholder: 'X',
    // on every box: iOS offers "From Messages" only for the focused one
    autocomplete: 'one-time-code',
  }));

  const otpScreen = createEl(
    'div',
    { class: 'otp', 'data-screen': 'otp', hidden: true },
    createEl(
      'p',
      { class: 'otp-head' },
      `${ph('registerFormOtpHeadingPrefix', 'Enter the')} ${OTP_LENGTH} ${ph('registerFormOtpHeadingSuffix', 'Digit code sent on')} `,
      createEl('b', { class: 'otp-number' }),
      createEl('button', {
        type: 'button',
        class: 'change',
        'data-action': 'change-number',
        'data-cta': dlKey('register-form', ph('registerFormChangeNumber', 'Change Number'), 'change-number'),
      }, ph('registerFormChangeNumber', 'Change Number')),
    ),
    createEl('div', { class: 'otp-boxes' }, ...otpBoxEls),
    createEl('p', { class: 'otp-error', hidden: true }, ph('registerFormOtpInvalid', "That code isn't right. Check and try again.")),
    createEl(
      'p',
      { class: 'resend' },
      createEl('span', { class: 'resend-timer' }, `${ph('registerFormResendIn', 'Resend code in')} `, createEl('span', { class: 'timer' }, '0:30')),
      createEl('button', {
        type: 'button', class: 'resend-link', 'data-action': 'resend', disabled: true,
      }, ph('registerFormResend', 'Resend Code')),
    ),
    createEl('button', { class: 'submit', type: 'button', 'data-action': 'verify-otp' }, ph('registerFormSubmitOtp', 'Submit')),
    createEl('p', {
      class: 'status', role: 'status', 'aria-live': 'polite', 'data-status': 'otp',
    }),
  );

  const successScreen = createEl(
    'div',
    { class: 'success', 'data-screen': 'success', hidden: true },
    createEl('div', { class: 'check', 'aria-hidden': 'true' }, createEl('span', { class: 'icon icon-check check-icon', 'aria-hidden': 'true' })),
    createEl('h3', { class: 'success-title' }, ph('registerFormSuccessTitle', "You're in! A new kind of journey awaits.")),
    createEl('p', { class: 'success-text' }, ph('registerFormSuccessText', "The countdown to extraordinary begins. We'll be in touch soon with your exclusive experience details.")),
    createEl('a', {
      class: 'back-home',
      href: '/',
      'data-cta': dlKey('register-form', ph('registerFormBackHome', 'Back to Home'), 'view'),
    }, ph('registerFormBackHome', 'Back to Home')),
  );

  const form = createEl('form', { class: 'form', novalidate: true }, fieldsScreen, otpScreen, successScreen);
  body.append(form);

  if (notice && notice.textContent.trim()) {
    notice.classList.add('notice');
    body.append(notice);
  }

  block.replaceChildren(media, body);
  decorateIcons(block);

  const getOtpBtn = form.querySelector('[data-action="get-otp"]');
  const verifyBtn = form.querySelector('[data-action="verify-otp"]');
  const changeBtn = form.querySelector('[data-action="change-number"]');
  const resendLink = form.querySelector('[data-action="resend"]');
  // the page's floating bar (blocks/floater) slides away rather than cover them
  [getOtpBtn, verifyBtn].forEach((btn) => { if (btn) btn.dataset.floaterAvoid = ''; });
  const otpError = form.querySelector('.otp-error');
  const otpNumber = form.querySelector('.otp-number');
  const resendWrap = form.querySelector('.resend');
  const timerEl = form.querySelector('.timer');
  const statusEls = {
    fields: form.querySelector('[data-status="fields"]'),
    otp: form.querySelector('[data-status="otp"]'),
  };
  const fields = Object.fromEntries(['firstname', 'lastname', 'email', 'pincode', 'mobile', 'consent', 'marketingConsent']
    .filter((name) => form[name])
    .map((name) => [name, form[name]]));

  const apiBase = resolveApiBase();
  const captcha = captchaLoader();

  // kept in this closure only: never storage, cookies, the DOM or the data layer
  let verificationToken = null;
  let screen = 'fields';
  let inFlight = false;
  // separate from inFlight: it must outlast the request that set it
  let otpLockedOut = false;

  // Analytics never receive personal values (names, email, phone, OTP, token);
  // only field names, stable error codes and status literals
  const dlComponent = componentOf(block);
  const formName = getMetadata('form-name') || 'register-interest';
  // each fires once per page load
  let firedFormView = false;
  let firedFormStart = false;
  let firedMobileEntered = false;
  const firedStripped = {};
  // form.firstField: the first field touched, reused by every event that reports it
  let firstFieldTouched = null;

  const track = (event, formData, increment = true) => dataLayerPush({
    event,
    form: { name: formName, ...formData },
    component: dlComponent,
    interaction: interaction(event, increment),
  });

  const trackFieldError = (step, errorField, errorCode, extra = {}, event = 'formError', increment = true) => track(event, {
    step, errorField, errorCode, errorDetail: dlKey(formName, errorField, errorCode), ...extra,
  }, increment);

  // last error code pushed per field, so re-validation doesn't repeat it
  const trackedErrorCode = {};

  // Get OTP reports every invalid field in one push, joined with ":"
  const trackBulkFieldErrors = (step, entries) => {
    track('formError', {
      step,
      errorField: entries.map((entry) => entry.name).join(':'),
      errorCode: entries.map((entry) => entry.code).join(':'),
      errorDetail: dlKey(formName, ...entries.flatMap((entry) => [entry.name, entry.code])),
    });
    entries.forEach((entry) => { trackedErrorCode[entry.name] = entry.code; });
  };

  // validators return { msg, code }; msg is display-only, code goes to analytics
  const valid = { msg: '' };
  // as the Reserve Now form: letters (one space in the first name), 2 letters at least (the space
  // not counted), 50 characters at most
  const nameValidator = (name, required, msgs, pattern) => (el) => {
    const value = el.value.trim();
    if (!value) return required ? { msg: msgs.required, code: `${name}-required` } : valid;
    if (!pattern.test(value)) return { msg: msgs.invalid, code: `${name}-invalid` };
    if (value.length > Number(NAME_MAX)) return { msg: nameTooLong, code: `${name}-too-long` };
    return value.replace(/ /g, '').length >= NAME_MIN ? valid : { msg: msgs.short, code: `${name}-too-short` };
  };
  const validators = {
    firstname: nameValidator('firstname', isFirstNameRequired, {
      required: firstNameRequired, invalid: firstNameInvalid, short: firstNameTooShort,
    }, FIRST_NAME_RE),
    lastname: nameValidator('lastname', isLastNameRequired, {
      required: lastNameRequired, invalid: lastNameInvalid, short: lastNameTooShort,
    }, LAST_NAME_RE),
    email: (el) => {
      const value = el.value.trim();
      if (!value) return isEmailRequired ? { msg: emailRequired, code: 'email-required' } : valid;
      return EMAIL_RE.test(value) ? valid : { msg: emailInvalid, code: 'email-invalid-format' };
    },
    pincode: (el) => {
      const value = el.value.trim();
      if (!value) return isPincodeRequired ? { msg: pincodeRequired, code: 'pincode-required' } : valid;
      return PINCODE_RE.test(value) ? valid : { msg: pincodeInvalid, code: 'pincode-invalid-format' };
    },
    mobile: (el) => {
      const digits = el.value.replace(/\D/g, '');
      if (!digits) return { msg: mobileRequired, code: 'mobile-required' };
      return MOBILE_RE.test(digits) ? valid : { msg: mobileInvalid, code: 'mobile-invalid-format' };
    },
    consent: (el) => (el.checked ? valid : { msg: consentMessages.consent, code: 'consent-required' }),
    marketingConsent: (el) => (el.checked ? valid : { msg: consentMessages.marketingConsent, code: 'marketing-consent-required' }),
  };

  const fieldWrap = (el) => el.closest('.field');
  const errorEl = (name) => form.querySelector(`.error[data-for="${name}"]`);

  // floating label: the field is "filled" when it has a value
  const updateFilled = (el) => {
    const wrap = fieldWrap(el);
    if (!wrap) return;
    wrap.classList.toggle('is-filled', el.type === 'checkbox' ? el.checked : !!el.value.trim());
  };

  const clearError = (name) => {
    fieldWrap(fields[name]).classList.remove('has-error');
    fields[name].removeAttribute('aria-invalid');
    fields[name].removeAttribute('aria-describedby');
    trackedErrorCode[name] = null;
  };

  // Not colour alone: aria-invalid plus aria-describedby on the error text.
  // shouldTrack=false updates the UI only, where the caller pushes its own error.
  const showError = (name, message, errorCode, shouldTrack = true) => {
    fieldWrap(fields[name]).classList.add('has-error');
    errorEl(name).textContent = message;
    fields[name].setAttribute('aria-invalid', 'true');
    fields[name].setAttribute('aria-describedby', errorEl(name).id);
    // required-field errors are reported only by the Get OTP bulk push
    if (!shouldTrack || /-required$/.test(errorCode || '')) return;
    if (trackedErrorCode[name] === errorCode) return;
    trackedErrorCode[name] = errorCode;
    trackFieldError('details', name, errorCode);
  };

  // only disabled in flight; validation runs on submit
  const refresh = () => { getOtpBtn.disabled = inFlight; };

  // fields the user has focused; only these validate on blur
  const touched = new Set();

  // strips what a field can't hold as it's typed or pasted; reported once per field
  const sanitize = (el, clean, errorCode) => {
    if (!el) return; // a field this form doesn't have
    el.addEventListener('input', () => {
      const cleaned = clean(el.value);
      if (cleaned === el.value) return;
      el.value = cleaned;
      if (firedStripped[el.name]) return;
      firedStripped[el.name] = true;
      trackFieldError('details', el.name, errorCode);
    });
  };
  // digits only, a pasted +91 / 91 dropped, max 10, first digit 6-9
  sanitize(fields.mobile, cleanMobile, 'mobile-input-rejected');
  // digits only, max 6, no leading 0
  sanitize(fields.pincode, (v) => v.replace(/\D/g, '').replace(/^0+/, '').slice(0, PINCODE_LENGTH), 'pincode-input-rejected');
  sanitize(fields.firstname, cleanFirstName, 'name-input-rejected');
  sanitize(fields.lastname, cleanLastName, 'name-input-rejected');
  sanitize(fields.email, capTld, 'email-tld-too-long');

  // lowercase on blur, not per keystroke (which would move the caret)
  fields.email.addEventListener('blur', () => {
    const lower = fields.email.value.toLowerCase();
    if (lower !== fields.email.value) fields.email.value = lower;
  });

  Object.entries(fields).forEach(([name, el]) => {
    el.addEventListener(el.type === 'checkbox' ? 'change' : 'input', () => {
      // clear the error as soon as the field becomes valid
      if (fieldWrap(el).classList.contains('has-error')) {
        const { msg, code } = validators[name](el);
        if (msg) showError(name, msg, code); else clearError(name);
      }
      updateFilled(el);
      refresh();
    });

    // the consent checkbox validates on submit only
    if (el.type === 'checkbox') return;
    el.addEventListener('focus', () => {
      touched.add(name);
      if (firedFormStart) return;
      firedFormStart = true;
      firstFieldTouched = name;
      track('formStart', { step: 'details', firstField: name });
    });
    el.addEventListener('blur', () => {
      if (name === 'mobile' && !firedMobileEntered && MOBILE_RE.test(fields.mobile.value)) {
        firedMobileEntered = true;
        track('mobileEntered', { step: 'details', firstField: firstFieldTouched });
      }
      if (!touched.has(name)) return;
      const { msg, code } = validators[name](el);
      if (msg) showError(name, msg, code);
    });
  });

  const setStatus = (which, message, isError) => {
    const node = statusEls[which];
    node.textContent = message || '';
    node.classList.toggle('is-error', !!isError);
  };

  const setScreen = (name) => {
    screen = name;
    block.dataset.screen = name;
    form.querySelectorAll('[data-screen]').forEach((s) => block.classList.remove(`is-${s.dataset.screen}`));
    block.classList.add(`is-${name}`);
    form.querySelectorAll('[data-screen]').forEach((s) => { s.hidden = s.dataset.screen !== name; });
  };

  // what the lead-submit payload carries beyond the fields, and what a valid fields screen does
  // next: nothing more and Get OTP, except in the Booking style (register-form-booking.js)
  let leadExtras = () => ({});
  // eslint-disable-next-line no-use-before-define -- called only on submit, once all is defined
  let afterFieldsValid = () => requestCode(false);

  // resend timer
  let timerId = null;
  const stopTimer = () => { if (timerId) { clearInterval(timerId); timerId = null; } };
  const startTimer = (seconds) => {
    stopTimer();
    let remaining = seconds;
    resendWrap.hidden = false; // hidden during a lockout
    resendWrap.classList.remove('can-resend');
    resendLink.disabled = true;
    const render = () => {
      timerEl.textContent = `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}`;
    };
    render();
    timerId = setInterval(() => {
      remaining -= 1;
      if (remaining > 0) {
        render();
        return;
      }
      stopTimer();
      timerEl.textContent = '0:00';
      resendWrap.classList.add('can-resend');
      resendLink.disabled = false;
    }, 1000);
  };

  // OTP boxes
  const otpValue = () => otpBoxEls.map((b) => b.value).join('');
  const refreshVerify = () => {
    verifyBtn.disabled = inFlight || otpLockedOut || otpValue().length !== OTP_LENGTH;
  };
  const showOtpError = (msg) => {
    otpError.textContent = msg;
    otpError.hidden = false;
    otpBoxEls.forEach((b) => b.classList.add('is-error'));
  };
  const hideOtpError = () => {
    otpError.hidden = true;
    otpBoxEls.forEach((b) => b.classList.remove('is-error'));
  };
  // also lifts a lockout
  const clearOtpBoxes = () => {
    otpLockedOut = false;
    otpBoxEls.forEach((b) => {
      b.value = '';
      b.disabled = false;
    });
    hideOtpError();
    refreshVerify();
  };

  // Spreads digits across the boxes from `start` and focuses the first empty one.
  // OS code autofill (iOS "From Messages", Android SMS) puts the whole code in one box.
  const fillFrom = (start, raw) => {
    const digits = String(raw).replace(/\D/g, '').slice(0, OTP_LENGTH - start);
    if (!digits) return;
    [...digits].forEach((d, n) => {
      const box = otpBoxEls[start + n];
      if (box) box.value = d;
    });
    hideOtpError();
    const next = otpBoxEls.findIndex((b) => !b.value);
    otpBoxEls[next === -1 ? OTP_LENGTH - 1 : next].focus();
    refreshVerify();
  };

  // a full code always starts at box 0, wherever it landed
  const fillStart = (digits, i) => (digits.length >= OTP_LENGTH ? 0 : i);

  otpBoxEls.forEach((boxInput, i) => {
    boxInput.addEventListener('input', () => {
      const digits = boxInput.value.replace(/\D/g, '');
      if (digits.length > 1) {
        boxInput.value = '';
        fillFrom(fillStart(digits, i), digits);
        return;
      }
      boxInput.value = digits;
      hideOtpError();
      if (boxInput.value && i < OTP_LENGTH - 1) otpBoxEls[i + 1].focus();
      refreshVerify();
    });
    boxInput.addEventListener('keydown', (e) => {
      if (e.key === 'Backspace' && !boxInput.value && i > 0) otpBoxEls[i - 1].focus();
    });
    boxInput.addEventListener('paste', (e) => {
      e.preventDefault();
      const digits = ((e.clipboardData || window.clipboardData).getData('text') || '').replace(/\D/g, '');
      fillFrom(fillStart(digits, i), digits);
    });
  });

  const api = (path, payload) => callApi(apiBase, path, payload);

  function busy(on) {
    inFlight = on;
    form.classList.toggle('is-busy', on);
    refresh();
    refreshVerify();
  }

  function surface(code, data = {}) {
    const spec = ERRORS[code] || ERRORS.INTERNAL_ERROR;
    // the server's message wins, except for INVALID_CODE (always our own copy)
    let msg = typeof data.message === 'string' && data.message.trim() && code !== 'INVALID_CODE'
      ? data.message : spec.msg;
    if (spec.retry && data.retryAfter) msg += ` Try again in ${Math.ceil(data.retryAfter / 60)} minute(s).`;

    if (spec.noResend) {
      stopTimer();
      resendWrap.classList.remove('can-resend');
      resendLink.disabled = true;
      resendWrap.hidden = true; // no frozen countdown; startTimer() shows it again
    }
    if (spec.allowResend) {
      stopTimer();
      timerEl.textContent = '0:00';
      resendWrap.classList.add('can-resend');
      resendLink.disabled = false;
    }
    if (spec.screen) {
      verificationToken = null;
      stopTimer();
      setScreen(spec.screen);
    }
    if (spec.lockout) {
      otpLockedOut = true;
      otpBoxEls.forEach((b) => { b.disabled = true; });
      refreshVerify();
    }

    // UI only: the callers push their own analytics for these
    if (spec.at === 'mobile') {
      showError('mobile', msg, undefined, false);
    } else if (spec.at === 'boxes' && screen === 'otp') {
      showOtpError(msg);
      // disabled boxes can't take focus
      (spec.lockout ? changeBtn : otpBoxEls[0]).focus();
      setStatus('otp', '');
    } else if (spec.at === 'boxes') {
      // e.g. LOCKED from otp-send while the OTP screen is hidden
      setStatus('fields', msg, true);
      setStatus('otp', '');
    } else {
      setStatus(spec.at === 'otp' ? 'otp' : 'fields', msg, true);
    }
  }

  // after a failed resend, hand the link back unless surface() took it away (lockout)
  const restoreResend = () => {
    if (!resendWrap.hidden && resendWrap.classList.contains('can-resend')) resendLink.disabled = false;
  };

  const phoneDigits = () => fields.mobile.value.replace(/\D/g, '');

  async function requestCode(isResend) {
    if (inFlight) return;
    busy(true);

    let captchaToken;
    if (captchaRequired()) {
      try {
        captchaToken = await captcha.token();
      } catch {
        busy(false);
        surface('CAPTCHA_FAILED');
        if (isResend) restoreResend();
        trackFieldError('otp-verify', 'captcha', 'captcha-failed', { otpStatus: 'failed' });
        return;
      }
    }

    // a resend reports otpResend instead
    if (!isResend) track('otpRequest', { step: 'otp-verify', otpStatus: 'requested' });
    const res = await api('otp-send', {
      phone: phoneDigits(),
      ...(captchaToken ? { captchaToken } : {}),
    });
    busy(false);

    if (res.code !== 'OTP_SENT') {
      surface(res.code, { ...res.data, message: res.message });
      if (isResend) restoreResend();
      trackFieldError('otp-verify', 'otp', OTP_SEND_ERROR_CODES[res.code] || 'otp-send-failed', { otpStatus: 'failed' });
      return;
    }

    if (isResend) track('otpResend', { step: 'otp-verify', otpStatus: 'resent' });
    else track('otpSent', { step: 'otp-verify', otpStatus: 'sent' });

    otpNumber.textContent = (res.data && res.data.maskedPhone) || `${DIAL_CODE} ${fields.mobile.value}`;
    clearOtpBoxes();
    setScreen('otp');
    setStatus('fields', '');
    startTimer((res.data && res.data.resendAfter) || 30);
    otpBoxEls[0].focus();
  }

  async function verifyAndSubmit() {
    // Enter in a digit box and the form's submit event reach here even with Submit disabled
    if (inFlight || otpLockedOut) return;
    if (otpValue().length !== OTP_LENGTH) {
      showOtpError("That code isn't right. Check and try again.");
      otpBoxEls[otpValue().length].focus();
      return;
    }
    busy(true);

    const verified = await api('otp-verify', { phone: phoneDigits(), code: otpValue() });

    if (verified.code !== 'OTP_VERIFIED') {
      busy(false);
      surface(verified.code, { ...verified.data, message: verified.message });
      trackFieldError('otp-verify', 'otp', OTP_VERIFY_ERROR_CODES[verified.code] || 'otp-invalid-code', { otpStatus: 'failed' });
      return;
    }

    stopTimer();
    verificationToken = verified.data.verificationToken;
    track('otpVerified', { step: 'otp-verify', otpStatus: 'verified' });

    // everything was collected on the first screen, so the lead is submitted now, in the
    // lead API's shape (the same on the home page and the dealer microsite, which only
    // changes the form type and adds the dealer: register-form-booking.js)
    const q = new URLSearchParams(window.location.search);
    const firstName = fields.firstname.value.trim();
    const lastName = fields.lastname.value.trim();
    const email = fields.email.value.trim().toLowerCase();
    const pincode = fields.pincode?.value.trim() || '';
    const phone = phoneDigits();
    // the second consent covers marketing, personalisation and advertising (event invites)
    const marketing = !!fields.marketingConsent?.checked;
    track('formSubmitAttempt', { step: 'confirm' });
    // attribution: current-page params win; persisted ones (scripts/utils/attribution.js)
    // fill in whatever this page doesn't carry; only the values there are, flat
    const utm = {
      ...getAttribution(),
      ...Object.fromEntries(
        Object.entries(UTM_PARAMS)
          .map(([k, param]) => [k, q.get(param) || ''])
          .filter(([, v]) => v !== ''),
      ),
    };
    const created = await api('lead-submit', {
      firstMiddleName: firstName,
      lastName,
      email,
      mobile: phone,
      verificationToken,
      pinCode: pincode,
      formType: FORM_TYPE,
      privacyConsent: fields.consent.checked,
      marketingConsent: marketing,
      personalization: marketing,
      modelEventInvites: marketing,
      ...Object.fromEntries(Object.entries(UTM_LEAD_KEYS)
        .filter(([k]) => utm[k])
        .map(([k, key]) => [key, utm[k]])),
      // the Booking style's form type and dealer (register-form-booking.js) replace or add to these
      ...(await leadExtras()),
    });
    verificationToken = null; // single-use, consumed by the server either way
    busy(false);

    if (created.code !== 'LEAD_CREATED') {
      surface(created.code, { ...created.data, message: created.message });
      // no increment: it answers formSubmitAttempt and reports the same count
      // the API's code as a value: LEAD_UPSTREAM_ERROR -> lead-upstream-error
      const failure = token(String(created.code || '').replace(/_/g, '-')) || 'submit-server-error';
      trackFieldError('confirm', 'submit', failure, {}, 'formSubmitFailure', false);
      return;
    }

    const [hashedEmail, hashedPhone] = await Promise.all([sha256Hex(email), sha256Hex(phone)]);
    track('leadSubmit', {
      leadType: formName,
      leadStatus: 'submitted',
      leadId: token(created.data?.leadId) || 'not-set',
      preferredDealer: token(block.dataset.leadDealer) || 'not-set',
      city: token(block.dataset.leadCity) || 'not-set',
      hashedEmail,
      hashedPhone,
    }, false);

    if (redirectUrl) {
      // lets the thank-you page refuse direct visits (require-referral metadata, scripts.js)
      try {
        markReferral(new URL(redirectUrl, window.location.origin).pathname);
      } catch {
        // best effort; never block the redirect
      }
      // delayed so the leadSubmit beacon leaves first
      window.setTimeout(() => window.location.assign(redirectUrl), 300);
      return;
    }
    setScreen('success');
    setStatus('otp', '');
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (screen !== 'fields' || inFlight) return;
    // show every error at once, reported as one combined push
    let firstInvalid = null;
    const invalidFields = [];
    // (only the fields the form has)
    Object.entries(validators).filter(([name]) => fields[name]).forEach(([name, fn]) => {
      const { msg, code } = fn(fields[name]);
      if (!msg) {
        clearError(name);
        return;
      }
      showError(name, msg, code, false);
      invalidFields.push({ name, code });
      firstInvalid = firstInvalid || fields[name];
    });
    if (invalidFields.length) {
      trackBulkFieldErrors('details', invalidFields);
      firstInvalid.focus();
      return;
    }
    afterFieldsValid();
  });

  verifyBtn.addEventListener('click', verifyAndSubmit);

  // also lifts a lockout: the server locks per number, so a new number is a way out
  const returnToFields = () => {
    stopTimer();
    verificationToken = null;
    clearOtpBoxes();
    setScreen('fields');
    setStatus('fields', '');
    // a pop-up (Booking's OTP dialog) closes first: closing hands focus back to what opened it
    block.querySelectorAll('dialog[open]').forEach((dialog) => dialog.close());
    // the number to change, in view and focused (still in the click, so phones open the keyboard)
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const phone = window.matchMedia('(width < 900px)').matches;
    (fields.mobile.closest('.field') || fields.mobile).scrollIntoView({
      behavior: calm ? 'instant' : 'smooth', block: phone ? 'center' : 'nearest',
    });
    fields.mobile.focus({ preventScroll: true });
  };
  changeBtn.addEventListener('click', returnToFields);
  back.addEventListener('click', returnToFields);

  resendLink.addEventListener('click', () => {
    if (resendLink.disabled || inFlight) return;
    // off until startTimer() or restoreResend() hands it back
    resendLink.disabled = true;
    clearOtpBoxes();
    requestCode(true);
  });

  // CAPTCHA script loads on first mobile focus
  if (captchaRequired()) {
    fields.mobile.addEventListener('focus', () => { captcha.load().catch(() => {}); }, { once: true });
  }

  // autofilled / pre-filled values
  Object.values(fields).filter((el) => el.type !== 'checkbox').forEach(updateFilled);

  if (bookingModule) {
    const decorateBooking = await bookingModule;
    decorateBooking(block, {
      form,
      fields,
      ph,
      createEl,
      setScreen,
      getScreen: () => screen,
      requestCode: () => requestCode(false),
      requestSent: requestSentRow?.querySelector(':scope > div') || requestSentRow,
      map: {
        name: rowText(mapNameRow),
        address: rowText(mapAddressRow),
        coordinates: rowText(mapCoordsRow),
      },
      // Find Us Card (the Booking style's wayfind option): region, city, PIN, note
      wayfind: Object.fromEntries(['region', 'city', 'pin', 'note']
        .map((key, i) => [key, rowText(wayfindRows[i])])),
      setLeadExtras: (fn) => { leadExtras = fn; },
      setAfterFieldsValid: (fn) => { afterFieldsValid = fn; },
    });
  } else {
    setScreen('fields');
  }

  // formView: once the form has been at least half visible for 1s
  if ('IntersectionObserver' in window) {
    let viewTimer = null;
    const viewObserver = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting && entry.intersectionRatio >= 0.5) {
          if (viewTimer || firedFormView) return;
          viewTimer = window.setTimeout(() => {
            firedFormView = true;
            viewObserver.disconnect();
            track('formView', { step: 'details', screenType: 'inline' });
          }, 1000);
        } else if (viewTimer) {
          window.clearTimeout(viewTimer);
          viewTimer = null;
        }
      });
    }, { threshold: [0.5] });
    viewObserver.observe(block);
  }

  window.addEventListener('pagehide', stopTimer, { once: true });
}
