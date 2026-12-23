import { describe, it, expect } from 'vitest';
import {
    validateEmail,
    validatePassword,
    calculatePasswordStrength,
    isDisposableDomain,
    isSpamPattern,
    isHoneypotTriggered,
    isSubmissionTooFast
} from '../../../src/shared/EmailValidator';

describe('EmailValidator & Spam Detection', () => {
    describe('Legitimate Emails', () => {
        it('accepts standard legitimate work and personal emails', () => {
            const validEmails = [
                'ar.keshavanarayan@gmail.com',
                'alex.smith@company.org',
                'architect@studio-norman.co.uk',
                'design.lead@aec-solutions.io',
                'user123@yahoo.com',
                'contact@prevue3d.com'
            ];

            for (const email of validEmails) {
                const res = validateEmail(email);
                expect(res.isValid, `Expected ${email} to be valid: ${res.error}`).toBe(true);
            }
        });
    });

    describe('Disposable & Temporary Email Detection', () => {
        it('detects and blocks known disposable email domains', () => {
            const disposableEmails = [
                'test@mailinator.com',
                'user123@10minutemail.com',
                'burner@guerrillamail.com',
                'throwaway@tempmail.com',
                'spam@sharklasers.com',
                'inbox@yopmail.com',
                'account@dispostable.com',
                'random@temp-mail.org',
                'temp@mohmal.com',
                'drop@nada.ltd',
                'burner@trashmail.com'
            ];

            for (const email of disposableEmails) {
                const res = validateEmail(email);
                expect(res.isValid, `Expected ${email} to be rejected`).toBe(false);
                expect(res.isDisposable).toBe(true);
            }
        });

        it('detects disposable subdomains and keyword patterns', () => {
            expect(isDisposableDomain('sub.mailinator.com')).toBe(true);
            expect(isDisposableDomain('temp-inbox-service.com')).toBe(true);
            expect(isDisposableDomain('burnermail-quick.org')).toBe(true);
            expect(isDisposableDomain('throwaway123.net')).toBe(true);
        });
    });

    describe('Spam & Gibberish Pattern Detection', () => {
        it('detects high-entropy random hex hashes in local-part', () => {
            expect(isSpamPattern('4f8a9e2c1d3b4a5f')).toBe(true);
            expect(validateEmail('4f8a9e2c1d3b4a5f@gmail.com').isSpam).toBe(true);
        });

        it('detects extreme repetitive characters', () => {
            expect(isSpamPattern('aaaaaaa')).toBe(true);
            expect(isSpamPattern('11111111')).toBe(true);
            expect(isSpamPattern('abcabcabcabc')).toBe(true);
        });

        it('detects keyboard walks', () => {
            expect(isSpamPattern('qwertyuiop')).toBe(true);
            expect(isSpamPattern('asdfghjkl')).toBe(true);
        });

        it('detects extreme consonant clusters without vowels', () => {
            expect(isSpamPattern('bcdfghjklmn')).toBe(true);
            expect(isSpamPattern('zxvqptrk')).toBe(true);
        });

        it('does not flag normal names as spam', () => {
            expect(isSpamPattern('keshav')).toBe(false);
            expect(isSpamPattern('sarah.connor')).toBe(false);
            expect(isSpamPattern('john_doe99')).toBe(false);
        });
    });

    describe('Password Validation', () => {
        it('rejects passwords shorter than 8 characters', () => {
            expect(validatePassword('Abc1').isValid).toBe(false);
        });

        it('rejects passwords without numbers or symbols', () => {
            expect(validatePassword('OnlyLettersHere').isValid).toBe(false);
        });

        it('rejects passwords without letters', () => {
            expect(validatePassword('1234567890').isValid).toBe(false);
        });

        it('accepts valid passwords', () => {
            expect(validatePassword('SecurePass123!').isValid).toBe(true);
            expect(validatePassword('AecViewer2026').isValid).toBe(true);
        });
    });

    describe('Password Strength Evaluation', () => {
        it('returns score 0 for empty string', () => {
            expect(calculatePasswordStrength('').score).toBe(0);
        });

        it('rates short passwords as weak (score 1)', () => {
            const res = calculatePasswordStrength('Short1!');
            expect(res.score).toBe(1);
            expect(res.label).toBe('Weak');
        });

        it('rates passwords with letters and numbers as good (score 2)', () => {
            const res = calculatePasswordStrength('pass12345');
            expect(res.score).toBe(2);
            expect(res.label).toBe('Good');
        });

        it('rates complex passwords with 10+ chars as strong (score 3)', () => {
            const res = calculatePasswordStrength('SuperSecure123!');
            expect(res.score).toBe(3);
            expect(res.label).toBe('Strong');
        });
    });

    describe('Bot Honeypot & Timing Guards', () => {
        it('flags honeypot when value is present', () => {
            expect(isHoneypotTriggered('http://spam-link.com')).toBe(true);
            expect(isHoneypotTriggered('')).toBe(false);
            expect(isHoneypotTriggered(null)).toBe(false);
        });

        it('detects submissions that occur faster than human typing', () => {
            const now = Date.now();
            expect(isSubmissionTooFast(now - 200, 700)).toBe(true);
            expect(isSubmissionTooFast(now - 1500, 700)).toBe(false);
        });
    });
});
