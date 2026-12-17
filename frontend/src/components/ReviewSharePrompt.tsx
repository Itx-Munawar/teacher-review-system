import React, { useEffect, useRef, useState } from 'react';
import Icon from './Icon';
import { SITE_URL } from '../utils/siteUrl';
import { copyText } from '../utils/clipboard';

interface ReviewSharePromptProps {
    teacherId: number;
    teacherName: string;
    /** The submit success line ("Thank you. Your review of …"). */
    message?: string;
    onDismiss?: () => void;
}

/**
 * Shown right after a review is submitted: the moment a student is most
 * willing to pass the teacher's page to classmates. WhatsApp first (where
 * UMT students actually share links), copy-link as the fallback.
 */
const ReviewSharePrompt: React.FC<ReviewSharePromptProps> = ({ teacherId, teacherName, message, onDismiss }) => {
    const [dismissed, setDismissed] = useState(false);
    const [copyState, setCopyState] = useState<'copied' | 'failed' | null>(null);
    const copyTimer = useRef<number | undefined>(undefined);

    useEffect(() => () => window.clearTimeout(copyTimer.current), []);

    if (dismissed) return null;

    const teacherUrl = `${SITE_URL}/teacher/${teacherId}`;
    const whatsappHref = `https://wa.me/?text=${encodeURIComponent(`Review ${teacherName} on UMT Teacher Reviews ${teacherUrl}`)}`;

    const handleCopy = async () => {
        const ok = await copyText(teacherUrl);
        setCopyState(ok ? 'copied' : 'failed');
        window.clearTimeout(copyTimer.current);
        copyTimer.current = window.setTimeout(() => setCopyState(null), 2500);
    };

    const handleDismiss = () => {
        setDismissed(true);
        onDismiss?.();
    };

    return (
        <div className="share-prompt" role="status">
            <button type="button" className="share-prompt-dismiss" aria-label="Dismiss share prompt" onClick={handleDismiss}>
                <Icon name="x" size={16} />
            </button>
            {message && (
                <p className="share-prompt-message">
                    <Icon name="check" size={16} />
                    <span>{message}</span>
                </p>
            )}
            <h3 className="share-prompt-title">Ask classmates to review</h3>
            <p className="share-prompt-sub">
                One review helps, a few tell the full story. Share {teacherName}&rsquo;s page with your class.
            </p>
            <div className="share-prompt-actions">
                <a className="share-prompt-whatsapp" href={whatsappHref} target="_blank" rel="noopener noreferrer">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">
                        <path d="M17.47 14.38c-.3-.15-1.75-.86-2.02-.96-.27-.1-.47-.15-.67.15-.2.3-.77.96-.94 1.16-.17.2-.35.22-.64.07-.3-.15-1.25-.46-2.38-1.47-.88-.79-1.47-1.76-1.65-2.06-.17-.3-.02-.46.13-.6.13-.14.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.03-.52-.07-.15-.67-1.6-.92-2.2-.24-.58-.49-.5-.67-.5h-.57c-.2 0-.52.07-.8.37-.27.3-1.04 1.02-1.04 2.48s1.07 2.88 1.21 3.08c.15.2 2.1 3.2 5.08 4.48.71.31 1.26.49 1.7.63.71.23 1.36.2 1.87.12.57-.08 1.75-.72 2-1.41.25-.7.25-1.29.17-1.41-.07-.13-.27-.2-.57-.35zM12.04 21.5h-.01a9.45 9.45 0 0 1-4.82-1.32l-.35-.2-3.58.94.96-3.49-.23-.36a9.43 9.43 0 0 1-1.45-5.03c0-5.22 4.25-9.46 9.48-9.46a9.4 9.4 0 0 1 6.7 2.78 9.4 9.4 0 0 1 2.77 6.7c0 5.22-4.25 9.46-9.47 9.46zm8.06-17.52A11.32 11.32 0 0 0 12.04.64C5.76.64.65 5.75.65 12.03c0 2 .52 3.96 1.52 5.69L.55 23.64l6.05-1.59a11.37 11.37 0 0 0 5.43 1.38h.01c6.28 0 11.39-5.11 11.39-11.39 0-3.04-1.18-5.9-3.33-8.06z" />
                    </svg>
                    Share on WhatsApp
                </a>
                <button type="button" className="share-prompt-copy" onClick={handleCopy}>
                    {copyState === 'copied' ? (
                        <><Icon name="check" size={15} /> Copied!</>
                    ) : (
                        <><Icon name="link" size={15} /> Copy link</>
                    )}
                </button>
            </div>
            <span className="share-prompt-feedback" aria-live="polite">
                {copyState === 'copied' && 'Link copied to clipboard.'}
                {copyState === 'failed' && 'Copy did not work — the WhatsApp button still shares the link.'}
            </span>
        </div>
    );
};

export default ReviewSharePrompt;
