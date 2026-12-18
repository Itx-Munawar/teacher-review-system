import React, { useState, useRef, useEffect, useMemo, useId } from 'react';

interface SearchableDropdownProps {
    label: string;
    value: string[];
    onChange: (value: string[]) => void;
    options: string[];
    placeholder?: string;
    required?: boolean;
    id?: string;
    /** 'page' renders a full-height picker: no label/display bar, list always open */
    variant?: 'inline' | 'page';
    /** When provided, tapping the field on mobile opens the full-screen course page */
    onPageRequest?: () => void;
    /** Page variant: called when the user taps Done */
    onDone?: () => void;
}

const SearchableDropdown: React.FC<SearchableDropdownProps> = ({
    label,
    value,
    onChange,
    options,
    placeholder = 'Search or scroll to select...',
    required = false,
    id,
    variant = 'inline',
    onPageRequest,
    onDone,
}) => {
    const isPage = variant === 'page';
    // ids wiring the combobox input to its listbox and options (a11y)
    const generatedId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
    const baseId = id ?? generatedId;
    const listId = `${baseId}-listbox`;
    const optionId = (key: string) => `${baseId}-option-${key}`;
    const [isOpen, setIsOpen] = useState(isPage);
    const [searchTerm, setSearchTerm] = useState('');
    const [isCustomMode, setIsCustomMode] = useState(false);
    const [customInput, setCustomInput] = useState('');
    const inputRef = useRef<HTMLInputElement>(null);
    const displayRef = useRef<HTMLButtonElement>(null);
    // Keyboard-highlighted row: 'other'/'quick-add' or an index into `filtered`.
    const [activeKey, setActiveKey] = useState<string | null>(null);
    const customInputRef = useRef<HTMLInputElement>(null);
    const listRef = useRef<HTMLDivElement>(null);
    const containerRef = useRef<HTMLDivElement>(null);

    const filtered = useMemo(() => {
        if (!searchTerm) return options;
        const lower = searchTerm.toLowerCase();
        return options.filter(opt => opt.toLowerCase().includes(lower));
    }, [searchTerm, options]);

    // Full-page picker: bring already-selected courses into view when it opens
    useEffect(() => {
        if (!isPage) return;
        const t = setTimeout(() => {
            listRef.current?.querySelector('.selected')?.scrollIntoView({ block: 'center' });
        }, 80);
        return () => clearTimeout(t);
    }, [isPage]);

    // Close on outside click (inline mode only — the page picker owns the screen)
    useEffect(() => {
        if (isPage) return;
        const handleClick = (e: MouseEvent) => {
            if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
                setIsOpen(false);
                setSearchTerm('');
                setIsCustomMode(false);
                setCustomInput('');
            }
        };
        document.addEventListener('mousedown', handleClick);
        return () => document.removeEventListener('mousedown', handleClick);
    }, [isPage]);


    const handleToggleSelect = (option: string) => {
        if (value.includes(option)) {
            onChange(value.filter(v => v !== option));
        } else {
            onChange([...value, option]);
        }
        setSearchTerm('');
    };

    const handleRemoveChip = (option: string) => {
        onChange(value.filter(v => v !== option));
    };

    const handleClearAll = () => {
        onChange([]);
        setSearchTerm('');
        setIsCustomMode(false);
        setCustomInput('');
    };

    const closePanel = (returnFocus: boolean) => {
        setIsOpen(false);
        setSearchTerm('');
        setIsCustomMode(false);
        setCustomInput('');
        setActiveKey(null);
        if (returnFocus) {
            setTimeout(() => displayRef.current?.focus(), 0);
        }
    };

    const handleToggle = () => {
        // Mobile: open the dedicated full-screen course page instead of the inline panel
        if (onPageRequest && window.matchMedia('(max-width: 768px)').matches) {
            onPageRequest();
            return;
        }
        if (isOpen) {
            closePanel(false);
        } else {
            setIsOpen(true);
            setSearchTerm('');
            setTimeout(() => inputRef.current?.focus(), 0);
        }
    };

    const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        setSearchTerm(e.target.value);
        setActiveKey(null);
        if (!isOpen) setIsOpen(true);
    };

    // Close the list and move focus to the review textarea (keyboard opens there)
    const handleDone = () => {
        if (isPage) {
            onDone?.();
            return;
        }
        setIsOpen(false);
        setSearchTerm('');
        setIsCustomMode(false);
        setCustomInput('');
        setTimeout(() => {
            document.getElementById('review-comment')?.focus();
        }, 0);
    };

    const handleOtherClick = () => {
        setIsCustomMode(true);
        setTimeout(() => customInputRef.current?.focus(), 0);
    };

    const handleCustomSubmit = () => {
        const trimmed = customInput.trim();
        if (trimmed && !value.includes(trimmed)) {
            onChange([...value, trimmed]);
        }
        setCustomInput('');
        setIsCustomMode(false);
        setSearchTerm('');
    };

    // Rows the arrow keys can land on, top to bottom.
    const rowKeys = useMemo<string[]>(() => {
        if (isCustomMode) return [];
        if (filtered.length === 0 && searchTerm) return ['quick-add'];
        return ['other', ...filtered.map((_, idx) => String(idx))];
    }, [isCustomMode, filtered, searchTerm]);

    // Keep the keyboard-highlighted row in view inside the scrollable list.
    useEffect(() => {
        if (!activeKey) return;
        const el = document.getElementById(optionId(activeKey));
        if (el && typeof el.scrollIntoView === 'function') {
            el.scrollIntoView({ block: 'nearest' });
        }
        // optionId is derived from a stable id, so it never changes.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [activeKey]);

    const activateRow = (key: string) => {
        if (key === 'other') {
            handleOtherClick();
        } else if (key === 'quick-add') {
            handleQuickAdd(searchTerm);
        } else {
            const option = filtered[Number(key)];
            if (option) handleToggleSelect(option);
        }
    };

    const handleSearchKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            if (rowKeys.length === 0) return;
            e.preventDefault();
            if (!isOpen) setIsOpen(true);
            const current = activeKey === null ? -1 : rowKeys.indexOf(activeKey);
            const next = e.key === 'ArrowDown'
                ? (current + 1) % rowKeys.length
                : (current - 1 + rowKeys.length) % rowKeys.length;
            setActiveKey(rowKeys[next]);
        } else if (e.key === 'Enter') {
            if (activeKey !== null && rowKeys.includes(activeKey)) {
                e.preventDefault();
                activateRow(activeKey);
            } else if (searchTerm.trim() && filtered.length === 0) {
                e.preventDefault();
                handleQuickAdd(searchTerm);
            }
        }
    };

    // Escape is handled here, not on document: closing this dropdown must not
    // also trigger a parent modal's Escape-to-close. In page mode with no
    // custom entry open, Escape is left to bubble so the modal can step back.
    const handleContainerKeyDown = (e: React.KeyboardEvent) => {
        if (e.key !== 'Escape') return;
        if (isCustomMode) {
            e.preventDefault();
            e.stopPropagation();
            setIsCustomMode(false);
            setCustomInput('');
            setTimeout(() => inputRef.current?.focus(), 0);
        } else if (!isPage && isOpen) {
            e.preventDefault();
            e.stopPropagation();
            closePanel(true);
        }
    };

    // Quick-add: when no results match, add the search term directly as a custom course
    const handleQuickAdd = (term: string) => {
        const trimmed = term.trim();
        if (trimmed && !value.includes(trimmed)) {
            onChange([...value, trimmed]);
        }
        setSearchTerm('');
        setIsCustomMode(false);
    };

    const handleCustomKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            handleCustomSubmit();
        }
        // Escape bubbles to the container handler, which exits custom mode.
    };

    // ---- Shared pieces -----------------------------------------------------

    const chipsNode = value.length > 0 && (
        <div className="searchable-dropdown-chips">
            {value.map((item, idx) => (
                <span key={idx} className="searchable-dropdown-chip">
                    {item}
                    <button
                        type="button"
                        className="searchable-dropdown-chip-remove"
                        onClick={() => handleRemoveChip(item)}
                        aria-label={`Remove ${item}`}
                    >
                        <span aria-hidden="true">×</span>
                    </button>
                </span>
            ))}
        </div>
    );

    const searchRow = (
        <div className="searchable-dropdown-search">
            <div className="searchable-dropdown-search-row">
                <input
                    ref={inputRef}
                    id={id}
                    type="text"
                    className="searchable-dropdown-input"
                    value={searchTerm}
                    onChange={handleInputChange}
                    onKeyDown={handleSearchKeyDown}
                    inputMode="search"
                    enterKeyHint="search"
                    placeholder="Type to filter..."
                    autoComplete="off"
                    role="combobox"
                    aria-label={label}
                    aria-expanded={isOpen && !isCustomMode}
                    aria-controls={listId}
                    aria-activedescendant={activeKey !== null && rowKeys.includes(activeKey) ? optionId(activeKey) : undefined}
                    aria-autocomplete="list"
                    aria-haspopup="listbox"
                />
                <button
                    type="button"
                    className="searchable-dropdown-done-btn"
                    onClick={handleDone}
                    aria-label="Done selecting courses"
                >
                    Done
                </button>
            </div>
        </div>
    );

    const listNode = (
        <div
            ref={listRef}
            id={listId}
            className="searchable-dropdown-list"
            // Custom-entry mode holds a text field and buttons, which cannot
            // live inside a listbox; it becomes a plain labelled group.
            role={isCustomMode ? 'group' : 'listbox'}
            aria-label={isCustomMode ? 'Add a custom course' : label}
            aria-multiselectable={isCustomMode ? undefined : true}
        >
            {isCustomMode ? (
                <div className="searchable-dropdown-custom">
                    <div className="searchable-dropdown-custom-label">Type your course name:</div>
                    <div className="searchable-dropdown-custom-row">
                        <input
                            ref={customInputRef}
                            type="text"
                            aria-label="Custom course name"
                            className="searchable-dropdown-custom-input"
                            value={customInput}
                            onChange={(e) => setCustomInput(e.target.value)}
                            onKeyDown={handleCustomKeyDown}
                            placeholder="e.g. Introduction to Psychology"
                            autoFocus
                        />
                        <button
                            type="button"
                            className="searchable-dropdown-custom-btn"
                            onClick={handleCustomSubmit}
                            disabled={!customInput.trim()}
                        >
                            Add
                        </button>
                        <button
                            type="button"
                            className="searchable-dropdown-custom-cancel"
                            onClick={() => { setIsCustomMode(false); setCustomInput(''); }}
                            aria-label="Cancel adding a custom course"
                        >
                            <span aria-hidden="true">✕</span>
                        </button>
                    </div>
                </div>
            ) : (
                <>
                    {filtered.length === 0 && searchTerm ? (
                        <div
                            id={optionId('quick-add')}
                            role="option"
                            aria-selected={false}
                            className={`searchable-dropdown-item searchable-dropdown-other ${activeKey === 'quick-add' ? 'searchable-dropdown-item-active' : ''}`}
                            onClick={() => handleQuickAdd(searchTerm)}
                            onMouseEnter={() => setActiveKey('quick-add')}
                        >
                            <span className="searchable-dropdown-check" aria-hidden="true">➕</span>
                            Add "{searchTerm}" as custom course
                        </div>
                    ) : (
                        <>
                            <div
                                id={optionId('other')}
                                role="option"
                                aria-selected={false}
                                className={`searchable-dropdown-item searchable-dropdown-other ${activeKey === 'other' ? 'searchable-dropdown-item-active' : ''}`}
                                onClick={handleOtherClick}
                                onMouseEnter={() => setActiveKey('other')}
                            >
                                <span className="searchable-dropdown-check" aria-hidden="true">✏️</span>
                                Other (type a custom course name)
                            </div>
                            {filtered.map((option, idx) => (
                                <div
                                    key={idx}
                                    id={optionId(String(idx))}
                                    className={`searchable-dropdown-item ${value.includes(option) ? 'selected' : ''} ${activeKey === String(idx) ? 'searchable-dropdown-item-active' : ''}`}
                                    onClick={() => handleToggleSelect(option)}
                                    onMouseEnter={() => setActiveKey(String(idx))}
                                    role="option"
                                    aria-selected={value.includes(option)}
                                >
                                    <span className="searchable-dropdown-check" aria-hidden="true">
                                        {value.includes(option) ? '✓' : ''}
                                    </span>
                                    {option}
                                </div>
                            ))}
                        </>
                    )}
                </>
            )}
        </div>
    );

    // ---- Render ------------------------------------------------------------

    // Full-screen picker: no label or display bar — search + Done + list only
    if (isPage) {
        return (
            <div className="searchable-dropdown searchable-dropdown-page" onKeyDown={handleContainerKeyDown}>
                {chipsNode}
                {searchRow}
                {listNode}
            </div>
        );
    }

    const summary = value.length === 0
        ? 'Select courses...'
        : `${value.length} course${value.length > 1 ? 's' : ''} selected`;

    return (
        <div className="searchable-dropdown" ref={containerRef} onKeyDown={handleContainerKeyDown}>
            <span className="searchable-dropdown-label" id={`${baseId}-label`}>
                {label}{required && <span aria-hidden="true"> *</span>}
            </span>
            {chipsNode}
            <div className="searchable-dropdown-display-wrap">
                <button
                    ref={displayRef}
                    type="button"
                    className="searchable-dropdown-display"
                    onClick={handleToggle}
                    aria-haspopup="listbox"
                    aria-expanded={isOpen}
                    aria-controls={listId}
                    aria-label={`${label}: ${value.length === 0 ? 'none selected' : value.join(', ')}`}
                >
                    <span className={`searchable-dropdown-value ${value.length === 0 ? 'placeholder' : ''}`}>
                        {summary}
                    </span>
                    <span className="searchable-dropdown-arrows" aria-hidden="true">
                        <span className={`searchable-dropdown-chevron ${isOpen ? 'open' : ''}`}>▾</span>
                    </span>
                </button>
                {value.length > 0 && (
                    <button
                        type="button"
                        className="searchable-dropdown-clear"
                        onClick={handleClearAll}
                        aria-label={`Clear all selected ${label.toLowerCase()}`}
                    >
                        <span aria-hidden="true">×</span>
                    </button>
                )}
            </div>
            {isOpen && (
                <div className="searchable-dropdown-panel">
                    {searchRow}
                    {listNode}
                </div>
            )}
        </div>
    );
};

export default SearchableDropdown;
