import React, { useState, useEffect, useRef, useId } from 'react';
import { searchAllTeachers } from '../services/api';
import { searchWithSnapshotFallback } from '../services/teacherSnapshot';
import { debounce } from '../utils/debounce';
import type { DebouncedFunction } from '../utils/debounce';
import Avatar from './Avatar';
import Icon from './Icon';
import { useRecentSearches } from '../hooks/useRecentSearches';
import type { Teacher } from '../types';

interface TeacherAutocompleteProps {
    value: string;
    onQueryChange: (value: string) => void;
    onSelect: (teacher: Teacher) => void;
    onCompare?: (teacher: Teacher) => void;
    isInCompare?: (teacher: Teacher) => boolean;
    placeholder?: string;
    inputRef?: React.RefObject<HTMLInputElement | null>;
    /** The sidebar list below already shows the matches, so a second list of
     *  suggestions on top of it is just a duplicate. Recent searches still show. */
    hideSuggestions?: boolean;
}

const TeacherAutocomplete: React.FC<TeacherAutocompleteProps> = ({
    value,
    onQueryChange,
    onSelect,
    onCompare,
    isInCompare,
    // The sidebar input is ~180px of usable width on a small laptop; a long
    // placeholder gets clipped mid-word. Keep it short and unambiguous.
    placeholder = 'Search by teacher or department',
    inputRef,
    hideSuggestions = false
}) => {
    // The input owns its text while the user types. Updating App state on every
    // keystroke re-rendered the whole page (and pushed a history entry per key
    // on mobile), which made typing feel delayed. Local state keeps each
    // keystroke inside this component; the parent is notified once the user
    // pauses.
    const [query, setQuery] = useState(value);
    const [suggestions, setSuggestions] = useState<Teacher[]>([]);
    const [open, setOpen] = useState(false);
    const [activeIndex, setActiveIndex] = useState(-1);
    const [showRecent, setShowRecent] = useState(false);
    const boxRef = useRef<HTMLDivElement>(null);
    // Stable ids wiring the combobox input to its listbox and options.
    const baseId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
    const listboxId = `${baseId}-listbox`;
    const optionId = (idx: number) => `${baseId}-option-${idx}`;
    const onQueryChangeRef = useRef(onQueryChange);

    // Last value sent to (or received from) the parent, so the controlled-prop
    // echo does not overwrite text typed during the debounce window.
    const lastNotifiedValue = useRef(value);
    const requestIdRef = useRef(0);
    const abortRef = useRef<AbortController | null>(null);
    const debouncedSuggest = useRef<DebouncedFunction<[string]> | null>(null);
    const notifyParent = useRef<DebouncedFunction<[string]> | null>(null);

    if (debouncedSuggest.current === null) {
        debouncedSuggest.current = debounce(async (rawQuery: string) => {
            const requestId = ++requestIdRef.current;
            abortRef.current?.abort();
            const controller = new AbortController();
            abortRef.current = controller;

            const isCurrent = () => requestId === requestIdRef.current && !controller.signal.aborted;
            const showSuggestions = (list: Teacher[]) => {
                setSuggestions(list);
                setActiveIndex(-1);
                // Don't pop the dropdown open if the user has already left.
                if (boxRef.current && boxRef.current.contains(document.activeElement)) {
                    setOpen(true);
                }
            };
            let showedProvisional = false;
            try {
                // A sleeping API can take many seconds to answer: after a short
                // wait, suggest matches from the build snapshot; live replaces them.
                const res = await searchWithSnapshotFallback(
                    searchAllTeachers(rawQuery, 8, controller.signal), rawQuery, 8,
                    (matches) => { if (isCurrent() && matches.length) { showedProvisional = true; showSuggestions(matches); } },
                );
                if (!isCurrent()) return;
                showSuggestions(res.data || []);
            } catch {
                if (!isCurrent()) return;
                if (showedProvisional) return; // keep the snapshot matches rather than nothing
                setSuggestions([]);
                setOpen(false);
            }
        }, 250);
    }

    if (notifyParent.current === null) {
        notifyParent.current = debounce((next: string) => {
            lastNotifiedValue.current = next;
            onQueryChangeRef.current(next);
        }, 400);
    }

    const { recentSearches, addSearch, removeSearch, clearSearches } = useRecentSearches();

    useEffect(() => {
        onQueryChangeRef.current = onQueryChange;
    }, [onQueryChange]);

    // Sync only genuine external changes (deep links, clearing after a
    // selection). Echoes of our own debounced update are ignored.
    useEffect(() => {
        if (value === lastNotifiedValue.current) return;
        notifyParent.current?.cancel();
        debouncedSuggest.current?.cancel();
        abortRef.current?.abort();
        requestIdRef.current += 1;
        lastNotifiedValue.current = value;
        setQuery(value);

        if (!value.trim()) {
            setSuggestions([]);
            setOpen(false);
            setShowRecent(false);
            setActiveIndex(-1);
        }
    }, [value]);

    useEffect(() => {
        const trimmed = query.trim();
        if (!trimmed) return;
        setShowRecent(false);
        debouncedSuggest.current?.(trimmed);
    }, [query]);

    // Close dropdown when clicking outside
    useEffect(() => {
        const handleClickOutside = (e: MouseEvent) => {
            if (boxRef.current && !boxRef.current.contains(e.target as Node)) {
                setOpen(false);
                setShowRecent(false);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    useEffect(() => () => {
        debouncedSuggest.current?.cancel();
        notifyParent.current?.cancel();
        abortRef.current?.abort();
    }, []);

    const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const next = e.target.value;
        setQuery(next);
        setActiveIndex(-1);
        setShowRecent(false);

        // A newer keystroke makes any in-flight suggestion request stale.
        abortRef.current?.abort();
        requestIdRef.current += 1;

        if (!next.trim()) {
            debouncedSuggest.current?.cancel();
            notifyParent.current?.cancel();
            lastNotifiedValue.current = '';
            setSuggestions([]);
            setOpen(false);
            onQueryChangeRef.current('');
            return;
        }

        notifyParent.current?.(next);
    };

    const handleFocus = () => {
        if (query.trim()) {
            if (suggestions.length > 0) setOpen(true);
        } else {
            // Show recent searches when focused with empty input
            setShowRecent(true);
            setOpen(true);
            setActiveIndex(-1);
        }
    };

    const handleRecentSelect = (term: string) => {
        addSearch(term);
        setShowRecent(false);
        setActiveIndex(-1);
        setQuery(term);
        notifyParent.current?.cancel();
        lastNotifiedValue.current = term;
        onQueryChangeRef.current(term);
    };


    const selectTeacher = (teacher: Teacher) => {
        addSearch(query.trim());
        debouncedSuggest.current?.cancel();
        notifyParent.current?.cancel();
        abortRef.current?.abort();
        requestIdRef.current += 1;
        lastNotifiedValue.current = '';
        setQuery('');
        setSuggestions([]);
        setOpen(false);
        setShowRecent(false);
        setActiveIndex(-1);
        onSelect(teacher);
    };

    const dropdownItems = showRecent ? recentSearches : (hideSuggestions ? [] : suggestions);
    const showDropdown = open && dropdownItems.length > 0;

    // Keep the keyboard-highlighted option in view inside the scrollable list.
    useEffect(() => {
        if (!showDropdown || activeIndex < 0) return;
        const el = document.getElementById(optionId(activeIndex));
        if (el && typeof el.scrollIntoView === 'function') {
            el.scrollIntoView({ block: 'nearest' });
        }
        // optionId is derived from a stable useId, so it never changes.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [showDropdown, activeIndex]);

    const handleKeyDown = (e: React.KeyboardEvent) => {
        const items = dropdownItems;
        if (e.key === 'Escape') {
            if (open) {
                e.preventDefault();
                e.stopPropagation();
                setOpen(false);
                setShowRecent(false);
                setActiveIndex(-1);
            }
            return;
        }
        if (items.length === 0) return;

        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            if (!open) {
                // Reopen a dismissed list and highlight its first/last entry.
                setOpen(true);
                setActiveIndex(e.key === 'ArrowDown' ? 0 : items.length - 1);
            } else if (e.key === 'ArrowDown') {
                setActiveIndex(prev => (prev + 1) % items.length);
            } else {
                setActiveIndex(prev => (prev - 1 + items.length) % items.length);
            }
        } else if (e.key === 'Enter' && open && activeIndex >= 0) {
            if (showRecent && recentSearches[activeIndex]) {
                e.preventDefault();
                handleRecentSelect(recentSearches[activeIndex]);
            } else if (!showRecent && suggestions[activeIndex]) {
                e.preventDefault();
                selectTeacher(suggestions[activeIndex]);
            }
        }
    };

    // Row action buttons act on mousedown (so the input keeps focus), which
    // means a following click must not fire the action a second time.
    // Keyboard activation produces a click with detail === 0 and no mousedown.
    const rowButtonProps = (action: () => void) => ({
        onMouseDown: (e: React.MouseEvent) => {
            e.preventDefault();
            e.stopPropagation();
            action();
        },
        onClick: (e: React.MouseEvent) => {
            e.stopPropagation();
            if (e.detail === 0) action();
        },
    });

    return (
        <div className="autocomplete" ref={boxRef}>
            <input
                type="text"
                inputMode="search"
                enterKeyHint="search"
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                placeholder={placeholder}
                aria-label={placeholder}
                role="combobox"
                aria-expanded={showDropdown}
                aria-controls={listboxId}
                aria-activedescendant={showDropdown && activeIndex >= 0 ? optionId(activeIndex) : undefined}
                aria-autocomplete="list"
                value={query}
                onChange={handleInputChange}
                onKeyDown={handleKeyDown}
                onFocus={handleFocus}
                className="search-input"
                ref={inputRef}
            />
            {showDropdown && (
                <div className="autocomplete-dropdown">
                    {showRecent && (
                        <div className="autocomplete-header">
                            <span>Recent Searches</span>
                            <button
                                type="button"
                                className="autocomplete-clear-btn"
                                {...rowButtonProps(() => {
                                    clearSearches();
                                    setShowRecent(false);
                                    setOpen(false);
                                })}
                            >
                                Clear all
                            </button>
                        </div>
                    )}
                    <ul
                        id={listboxId}
                        className="autocomplete-list"
                        role="listbox"
                        aria-label={showRecent ? 'Recent searches' : 'Teacher suggestions'}
                    >
                        {showRecent && recentSearches.map((term, idx) => (
                            <li
                                key={term}
                                role="presentation"
                                className={`autocomplete-item autocomplete-item-recent ${idx === activeIndex ? 'autocomplete-item-active' : ''}`}
                                onMouseDown={(e) => {
                                    e.preventDefault();
                                    handleRecentSelect(term);
                                }}
                                onMouseEnter={() => setActiveIndex(idx)}
                            >
                                <div
                                    id={optionId(idx)}
                                    role="option"
                                    aria-selected={idx === activeIndex}
                                    className="autocomplete-option-main"
                                >
                                    <Icon name="search" size={14} className="autocomplete-recent-icon" />
                                    <span className="autocomplete-recent-text">{term}</span>
                                </div>
                                <button
                                    type="button"
                                    className="autocomplete-remove-btn"
                                    {...rowButtonProps(() => removeSearch(term))}
                                    aria-label={`Remove ${term} from recent searches`}
                                >
                                    <span aria-hidden="true">×</span>
                                </button>
                            </li>
                        ))}
                        {!showRecent && suggestions.map((t, idx) => (
                            <li
                                key={t.id}
                                role="presentation"
                                className={`autocomplete-item ${idx === activeIndex ? 'autocomplete-item-active' : ''}`}
                                onMouseDown={(e) => {
                                    e.preventDefault();
                                    selectTeacher(t);
                                }}
                                onMouseEnter={() => setActiveIndex(idx)}
                            >
                                <div
                                    id={optionId(idx)}
                                    role="option"
                                    aria-selected={idx === activeIndex}
                                    className="autocomplete-option-main"
                                >
                                    <Avatar name={t.name} imageUrl={t.image_url} department={t.department} className="autocomplete-avatar" size={48} />
                                    <div className="autocomplete-text">
                                        <span className="autocomplete-name">{t.name}</span>
                                        <span className="autocomplete-dept">{t.department}</span>
                                    </div>
                                </div>
                                {onCompare && (
                                    <button
                                        type="button"
                                        {...rowButtonProps(() => onCompare(t))}
                                        className={`autocomplete-compare-btn ${isInCompare && isInCompare(t) ? 'autocomplete-compare-btn-active' : ''}`}
                                        aria-pressed={Boolean(isInCompare && isInCompare(t))}
                                        aria-label={isInCompare && isInCompare(t)
                                            ? `Remove ${t.name} from comparison`
                                            : `Add ${t.name} to comparison`}
                                        title="Add to comparison"
                                    >
                                        <span aria-hidden="true">{isInCompare && isInCompare(t) ? '✓' : '+'}</span>
                                    </button>
                                )}
                            </li>
                        ))}
                    </ul>
                </div>
            )}
        </div>
    );
};

export default TeacherAutocomplete;
