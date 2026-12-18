import React from 'react';
import Icon from './Icon';
import ThemeToggle from './ThemeToggle';

interface AppHeaderProps {
    showMobileMenu: boolean;
    setShowMobileMenu: React.Dispatch<React.SetStateAction<boolean>>;
    handleTabHome: () => void;
    handleTabAdmin: () => void;
    handleOpenQnA: () => void;
    setShowContactModal: (open: boolean) => void;
    setShowAboutModal: (open: boolean) => void;
    /** Brand is the page h1 only on the home view; other views have their own. */
    brandAsHeading?: boolean;
}

/** Public site header: brand link, mobile menu toggle and header actions. */
const AppHeader: React.FC<AppHeaderProps> = ({ showMobileMenu, setShowMobileMenu, handleTabHome, handleTabAdmin, handleOpenQnA, setShowContactModal, setShowAboutModal, brandAsHeading = false }) => (
    <header className="header" role="banner">
        <div className="header-top">
            <a
                className="header-brand"
                href="/"
                onClick={(e) => { e.preventDefault(); handleTabHome(); }}
                title="Back to the start page"
                aria-label="UMT Teacher Reviews - go to start page"
            >
                <img
                    src={`${import.meta.env.BASE_URL}umt-logo.webp`}
                    alt="UMT Logo"
                    className="header-logo"
                    width={48}
                    height={48}
                    decoding="async"
                />
                {brandAsHeading
                    ? <h1 className="header-brand-title" style={{ margin: 0 }}>UMT Teacher Reviews</h1>
                    : <p className="header-brand-title" style={{ margin: 0 }}>UMT Teacher Reviews</p>}
            </a>
            <div className="header-top-controls">
            <ThemeToggle />
            <button
                className={`menu-toggle${showMobileMenu ? ' menu-toggle-open' : ''}`}
                onClick={() => setShowMobileMenu(v => !v)}
                aria-expanded={showMobileMenu}
                aria-label={showMobileMenu ? 'Close menu' : 'Open menu'}
            >
                {showMobileMenu ? <Icon name="x" size={22} /> : <Icon name="menu" size={22} />}
            </button>
            </div>
        </div>
        <div className={`header-actions${showMobileMenu ? ' header-actions-open' : ''}`}>
            <button onClick={handleOpenQnA} className="admin-login-btn">
                <Icon name="message-square" size={16} /> Q&amp;A
            </button>
            <button onClick={() => { setShowContactModal(true); setShowMobileMenu(false); }} className="admin-login-btn">
                <Icon name="mail" size={16} /> Contact us
            </button>
            <button onClick={() => { setShowAboutModal(true); setShowMobileMenu(false); }} className="admin-login-btn">
                <Icon name="info" size={16} /> About
            </button>
            <button onClick={handleTabAdmin} className="admin-login-btn header-admin-link">
                <Icon name="lock" size={14} /> Admin login
            </button>
        </div>
    </header>
);

export default AppHeader;
