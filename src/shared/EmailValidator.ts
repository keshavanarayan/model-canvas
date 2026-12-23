/**
 * EmailValidator.ts
 *
 * Validates email addresses and passwords.
 * Detects and blocks disposable email domains, spam patterns, and automated bots.
 */

export interface EmailValidationResult {
    isValid: boolean;
    error?: string;
    isDisposable?: boolean;
    isSpam?: boolean;
}

export interface PasswordValidationResult {
    isValid: boolean;
    error?: string;
}

/**
 * Common disposable, temporary, and throwaway email domains.
 */
const DISPOSABLE_DOMAINS = new Set<string>([
    'mailinator.com',
    'tempmail.com',
    '10minutemail.com',
    '10minutemail.net',
    '10minutemail.co.uk',
    '10minutemail.de',
    '20minutemail.com',
    '30minutemail.com',
    'guerrillamail.com',
    'guerrillamail.net',
    'guerrillamail.org',
    'guerrillamail.biz',
    'guerrillamail.de',
    'guerrillamail.info',
    'guerrillamailblock.com',
    'grr.la',
    'sharklasers.com',
    'trashmail.com',
    'trashmail.net',
    'trashmail.me',
    'trashmail.at',
    'trashmail.io',
    'trashmail.org',
    'trashymail.com',
    'yopmail.com',
    'yopmail.net',
    'yopmail.fr',
    'getairmail.com',
    'dispostable.com',
    'fakeinbox.com',
    'temp-mail.org',
    'temp-mail.io',
    'tempmailo.com',
    'throwawaymail.com',
    'throwawayemailaddress.com',
    'mohmal.com',
    'nada.ltd',
    'getnada.com',
    'inboxkitten.com',
    'crazymailing.com',
    'tempail.com',
    'emailondeck.com',
    'burnermail.io',
    'pokemail.net',
    'spam4.me',
    'mytemp.email',
    'generator.email',
    'dropmail.me',
    'tempinbox.com',
    'disposablemail.com',
    'maildrop.cc',
    'harakirimail.com',
    'mailnesia.com',
    'mintemail.com',
    'filzmail.com',
    'binkmail.com',
    'bobmail.info',
    'chammy.info',
    'devnullmail.com',
    'letthemeatspam.com',
    'mailin8r.com',
    'mailinator2.com',
    'notmailinator.com',
    'reallymymail.com',
    'reconmail.com',
    'safetymail.info',
    'sendspamhere.com',
    'sogetthis.com',
    'spambob.com',
    'spambob.net',
    'spambob.org',
    'spambog.com',
    'spambog.de',
    'spambog.ru',
    'spamcatcher.com',
    'spamday.com',
    'spamex.com',
    'spamgourmet.com',
    'spamhole.com',
    'spamify.com',
    'spaminator.de',
    'spammotel.com',
    'spamspot.com',
    'suremail.info',
    'tempe-mail.com',
    'tempr.email',
    'wegwerfmail.de',
    'wegwerfmail.net',
    'wegwerfmail.org',
    'whyspam.me',
    'willselfdestruct.com',
    'zoemail.com',
    '0-mail.com',
    '2prong.com',
    'anonymbox.com',
    'boximail.com',
    'deadaddress.com',
    'dumpmail.de',
    'e4ward.com',
    'emailsensei.com',
    'fastacura.com',
    'gishpuppy.com',
    'hidemail.de',
    'incognitomail.org',
    'jetable.org',
    'kasmail.com',
    'meltmail.com',
    'mytempemail.com',
    'oneoffmail.com',
    'pookmail.com',
    'quickinbox.com',
    'shortmail.com',
    'sneakemail.com',
    'sofort-mail.de',
    'spambox.us',
    'temporaryinbox.com',
    'trash-mail.at',
    'vmani.com',
    'wrk.ovh',
    'zippymail.info',
    'zillamail.com',
    'inboxalias.com',
    'armyspy.com',
    'cuvox.de',
    'dayrep.com',
    'fleckens.hu',
    'gustr.com',
    'jourrapide.com',
    'rhyta.com',
    'superrito.com',
    'teleworm.us',
    'tinypm.com',
    'fakermail.com',
    'fakemailgenerator.com',
    'emailfake.com',
    'trashinbox.com',
    'instantmail.io',
    'luxusmail.org'
]);

/**
 * Regular expressions for generic throwaway or disposable domain keywords.
 */
const DISPOSABLE_DOMAIN_KEYWORDS = /(?:^|\.)[a-z0-9-]*(?:temp[-_]?mail|temp[-_]?inbox|temporary[-_]?mail|dispos|throwaway|fake[-_]?mail|fake[-_]?inbox|trash[-_]?mail|10min(?:ute)?|guerrilla|burner[-_]?mail)[a-z0-9-]*\.[a-z]{2,}$/i;

/**
 * Standard email format regex adhering to RFC specifications.
 */
const EMAIL_REGEX = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;

/**
 * Reserved test domains that cannot receive real emails.
 */
const INVALID_TLD_DOMAINS = new Set<string>([
    'localhost',
    'test',
    'example',
    'invalid',
    'local'
]);

/**
 * Checks whether an email domain is disposable or temporary.
 */
export function isDisposableDomain(domain: string): boolean {
    const cleanDomain = domain.toLowerCase().trim();
    if (DISPOSABLE_DOMAINS.has(cleanDomain)) {
        return true;
    }

    // Check subdomains (e.g. user@abc.mailinator.com)
    const domainParts = cleanDomain.split('.');
    for (let i = 1; i < domainParts.length - 1; i++) {
        const parentDomain = domainParts.slice(i).join('.');
        if (DISPOSABLE_DOMAINS.has(parentDomain)) {
            return true;
        }
    }

    // Check keyword pattern
    return DISPOSABLE_DOMAIN_KEYWORDS.test(cleanDomain);
}

/**
 * Checks whether the email local-part resembles automated gibberish or spam.
 */
export function isSpamPattern(localPart: string): boolean {
    const clean = localPart.toLowerCase().trim();

    // 1. Long random hex hash (e.g., 4f8a9e2c1d3b4a5f)
    if (/^[0-9a-f]{16,}$/.test(clean)) {
        return true;
    }

    // 2. High repetition of single characters (e.g. aaaaaaa or 11111111)
    if (/^(.)\1{5,}$/.test(clean)) {
        return true;
    }

    // 3. Repeated pattern (e.g. abcabcabcabc)
    if (/^(.{2,4})\1{3,}$/.test(clean)) {
        return true;
    }

    // 4. Keyboard walk patterns (length >= 8)
    const keyboardWalks = ['asdfghjk', 'qwertyui', 'zxcvbnm', '12345678', 'qazwsxedc'];
    for (const walk of keyboardWalks) {
        if (clean.includes(walk)) {
            return true;
        }
    }

    // 5. Extreme consonant cluster (6+ consecutive consonants without vowel/number)
    // Exclude valid abbreviations or short names
    const lettersOnly = clean.replace(/[^a-z]/g, '');
    if (lettersOnly.length >= 7) {
        const hasVowels = /[aeiouy]/.test(lettersOnly);
        if (!hasVowels) {
            return true;
        }
        // 6 or more consecutive consonants
        if (/[^aeiouy0-9._+-]{6,}/.test(clean)) {
            return true;
        }
    }

    return false;
}

/**
 * Validates an email address against syntax, disposable domains, and spam patterns.
 */
export function validateEmail(email: string): EmailValidationResult {
    const trimmed = (email || '').trim();

    if (!trimmed) {
        return { isValid: false, error: 'Email address is required.' };
    }

    if (trimmed.length > 254) {
        return { isValid: false, error: 'Email address exceeds maximum length.' };
    }

    if (!EMAIL_REGEX.test(trimmed)) {
        return { isValid: false, error: 'Please enter a valid email address.' };
    }

    const [localPart, domain] = trimmed.split('@');
    if (!localPart || !domain) {
        return { isValid: false, error: 'Please enter a valid email address.' };
    }

    if (localPart.length > 64) {
        return { isValid: false, error: 'Email username is too long.' };
    }

    // Check reserved / invalid domains
    const tld = domain.split('.').pop()?.toLowerCase();
    if (!tld || INVALID_TLD_DOMAINS.has(tld) || INVALID_TLD_DOMAINS.has(domain.toLowerCase())) {
        return { isValid: false, error: 'Email domain is not valid.' };
    }

    // Check disposable / temp email providers
    if (isDisposableDomain(domain)) {
        return {
            isValid: false,
            isDisposable: true,
            error: 'Disposable and temporary email addresses are not permitted. Please use a work or personal email.'
        };
    }

    // Check spam patterns in the local part
    if (isSpamPattern(localPart)) {
        return {
            isValid: false,
            isSpam: true,
            error: 'Email address looks suspicious. Please provide a standard email address.'
        };
    }

    return { isValid: true };
}

/**
 * Validates password strength for registration and login.
 */
export function validatePassword(password: string): PasswordValidationResult {
    if (!password) {
        return { isValid: false, error: 'Password is required.' };
    }

    if (password.length < 8) {
        return { isValid: false, error: 'Password must have at least 8 characters.' };
    }

    if (password.length > 128) {
        return { isValid: false, error: 'Password exceeds maximum length.' };
    }

    // Must contain at least one letter and at least one digit or symbol
    const hasLetter = /[a-zA-Z]/.test(password);
    const hasNumberOrSymbol = /[0-9!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?]/.test(password);

    if (!hasLetter || !hasNumberOrSymbol) {
        return {
            isValid: false,
            error: 'Password must contain at least one letter and one number or symbol.'
        };
    }

    return { isValid: true };
}

/**
 * Checks if the invisible honeypot field has a value (bot detection).
 */
export function isHoneypotTriggered(honeypotValue: string | null | undefined): boolean {
    return Boolean(honeypotValue && honeypotValue.trim().length > 0);
}

/**
 * Checks if the form submission was suspiciously fast (automated script).
 * Minimum threshold defaults to 700ms.
 */
export function isSubmissionTooFast(startTimeMs: number, thresholdMs: number = 700): boolean {
    if (!startTimeMs || startTimeMs <= 0) return false;
    const elapsed = Date.now() - startTimeMs;
    return elapsed < thresholdMs;
}

export interface PasswordStrengthResult {
    score: number; // 0: None, 1: Weak, 2: Good, 3: Strong
    label: string;
    feedback: string;
}

/**
 * Evaluates password strength dynamically for real-time visual UI indicators.
 */
export function calculatePasswordStrength(password: string): PasswordStrengthResult {
    if (!password) {
        return { score: 0, label: '', feedback: '' };
    }

    if (password.length < 8) {
        return { score: 1, label: 'Weak', feedback: 'Minimum 8 characters needed.' };
    }

    let varietyCount = 0;
    if (/[a-z]/.test(password)) varietyCount++;
    if (/[A-Z]/.test(password)) varietyCount++;
    if (/[0-9]/.test(password)) varietyCount++;
    if (/[!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?]/.test(password)) varietyCount++;

    if (password.length >= 10 && varietyCount >= 3) {
        return { score: 3, label: 'Strong', feedback: 'Strong password.' };
    }

    if (varietyCount >= 2) {
        return { score: 2, label: 'Good', feedback: 'Good password.' };
    }

    return { score: 1, label: 'Weak', feedback: 'Add letters and numbers.' };
}

