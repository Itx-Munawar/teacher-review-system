import React, { useEffect, useRef, useState } from 'react';

interface LazySectionProps {
    children: React.ReactNode;
    placeholder?: React.ReactNode;
    className?: string;
}

const LazySection: React.FC<LazySectionProps> = ({ children, placeholder, className }) => {
    const ref = useRef<HTMLDivElement>(null);
    const [visible, setVisible] = useState(false);

    useEffect(() => {
        const el = ref.current;
        if (!el) return;
        // No IntersectionObserver (very old browser, test DOM): show the
        // section rather than leaving it blank forever.
        if (typeof IntersectionObserver === 'undefined') {
            setVisible(true);
            return;
        }
        const observer = new IntersectionObserver((entries) => {
            if (entries[0].isIntersecting) {
                setVisible(true);
                observer.disconnect();
            }
        }, { rootMargin: '200px' });
        observer.observe(el);
        return () => observer.disconnect();
    }, []);

    return (
        <div ref={ref} className={className}>
            {visible ? children : (placeholder || null)}
        </div>
    );
};

export default LazySection;
