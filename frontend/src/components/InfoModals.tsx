import React, { useId } from 'react';
import Icon, { type IconName } from './Icon';
import { useFocusTrap } from '../hooks/useFocusTrap';

interface ModalProps {
    onClose: () => void;
}

interface InfoModalShellProps extends ModalProps {
    icon: IconName;
    title: string;
    children: React.ReactNode;
}

/**
 * Shared modal shell: a real dialog for assistive tech, focus trapped inside
 * while open, Escape (or an overlay tap) closes, and focus returns to the
 * button that opened it (handled by useFocusTrap).
 */
const InfoModalShell: React.FC<InfoModalShellProps> = ({ onClose, icon, title, children }) => {
    const trapRef = useFocusTrap(true, onClose);
    const titleId = useId();

    return (
        <div className="modal-overlay" role="presentation" onClick={() => onClose()}>
            <div
                ref={trapRef}
                className="modal-content"
                tabIndex={-1}
                role="dialog"
                aria-modal="true"
                aria-labelledby={titleId}
                onClick={(e) => e.stopPropagation()}
            >
                <h2 id={titleId} className="gradient-text modal-heading"><Icon name={icon} size={22} /> {title}</h2>
                {children}
                <button type="button" onClick={() => onClose()} className="modal-close-btn">Close</button>
            </div>
        </div>
    );
};

/** "About" dialog opened from the header. */
export const AboutModal: React.FC<ModalProps> = ({ onClose }) => (
    <InfoModalShell onClose={onClose} icon="book-open" title="About UMT Teacher Reviews">
        <p>This platform allows students to write and read reviews about their teachers anonymously.</p>
        <hr />
        <p><strong>Version:</strong> 2.0</p>
    </InfoModalShell>
);

/** "Contact us" dialog opened from the header. */
export const ContactModal: React.FC<ModalProps> = ({ onClose }) => (
    <InfoModalShell onClose={onClose} icon="mail" title="Contact Us">
        <p>If you have any questions, need help, or want to give feedback, please send an email to:</p>
        <p><strong>umt.teacher.reviews@gmail.com</strong></p>
    </InfoModalShell>
);
