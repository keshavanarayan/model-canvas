import { afterEach, describe, expect, it, vi } from 'vitest';
import { setAnalyticsConsent, track } from '../../src/shared/Analytics';

describe('optional analytics consent', () => {
    afterEach(() => {
        setAnalyticsConsent(false);
        document.getElementById('prevue-google-analytics')?.remove();
        document.getElementById('prevue-microsoft-clarity')?.remove();
        delete (window as any).gtag;
        delete (window as any).clarity;
        delete (window as any).dataLayer;
        localStorage.removeItem('prevue_analytics_consent');
    });

    it('does not send events before the user opts in', () => {
        const gtag = vi.fn();
        (window as any).gtag = gtag;

        track('test_event');

        expect(gtag).not.toHaveBeenCalledWith('event', 'test_event', {});
    });

    it('loads analytics providers only after opt-in and stops tracking after opt-out', () => {
        const gtag = vi.fn();
        (window as any).gtag = gtag;
        (window as any).clarity = vi.fn();

        setAnalyticsConsent(true);
        track('test_event');

        expect(localStorage.getItem('prevue_analytics_consent')).toBe('granted');
        expect(document.getElementById('prevue-google-analytics')).not.toBeNull();
        expect(document.getElementById('prevue-microsoft-clarity')).not.toBeNull();
        expect(gtag).toHaveBeenCalledWith('event', 'test_event', {});

        setAnalyticsConsent(false);
        track('after_opt_out');

        expect(gtag).not.toHaveBeenCalledWith('event', 'after_opt_out', {});
        expect(localStorage.getItem('prevue_analytics_consent')).toBe('denied');
    });
});
