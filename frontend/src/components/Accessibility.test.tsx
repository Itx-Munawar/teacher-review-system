import React, { useState } from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import CompareBar from './CompareBar';
import { AboutModal } from './InfoModals';
import SearchableDropdown from './SearchableDropdown';
import type { Teacher } from '../types';

const UMER: Teacher = { id: 1, name: 'Umer Usman', department: 'SST', review_count: 3 };
const WAQAR: Teacher = { id: 2, name: 'Waqar Ashiq', department: 'SST', review_count: 5 };

describe('CompareBar remove chips', () => {
    it('are real buttons that remove by click and by keyboard', () => {
        const toggleCompare = vi.fn();
        render(
            <CompareBar
                compareList={[UMER, WAQAR]}
                compareLoading={false}
                toggleCompare={toggleCompare}
                clearCompare={vi.fn()}
                runCompare={vi.fn()}
            />,
        );

        const chip = screen.getByRole('button', { name: 'Remove Umer Usman from comparison' });
        expect(chip.tagName).toBe('BUTTON');
        expect(chip).toHaveAttribute('type', 'button');

        fireEvent.click(chip);
        expect(toggleCompare).toHaveBeenCalledWith(UMER);

        // Keyboard: a focused button fires click on Enter/Space natively;
        // assert it is focusable and that activation removes the teacher.
        const other = screen.getByRole('button', { name: 'Remove Waqar Ashiq from comparison' });
        other.focus();
        expect(document.activeElement).toBe(other);
        fireEvent.keyDown(other, { key: 'Enter' });
        fireEvent.click(other); // the click a browser fires for Enter on a button
        expect(toggleCompare).toHaveBeenCalledWith(WAQAR);
    });
});

describe('InfoModals dialog behaviour', () => {
    const Harness: React.FC = () => {
        const [open, setOpen] = useState(false);
        return (
            <>
                <button type="button" onClick={() => setOpen(true)}>About</button>
                {open && <AboutModal onClose={() => setOpen(false)} />}
            </>
        );
    };

    it('is a labelled modal dialog, traps Tab, Escape closes and focus returns', async () => {
        render(<Harness />);
        const opener = screen.getByRole('button', { name: 'About' });
        opener.focus();
        fireEvent.click(opener);

        const dialog = screen.getByRole('dialog', { name: /about umt teacher reviews/i });
        expect(dialog).toHaveAttribute('aria-modal', 'true');

        // Initial focus lands inside the dialog.
        await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));

        // Shift+Tab from the dialog container wraps to the last control.
        const close = screen.getByRole('button', { name: 'Close' });
        fireEvent.keyDown(document.activeElement!, { key: 'Tab', shiftKey: true });
        expect(document.activeElement).toBe(close);

        // Tab from the last (only) control wraps back inside instead of leaving.
        fireEvent.keyDown(close, { key: 'Tab' });
        expect(dialog.contains(document.activeElement)).toBe(true);

        fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(document.activeElement).toBe(opener);
    });
});

describe('SearchableDropdown keyboard support', () => {
    const Harness: React.FC<{ onParentKeyDown?: () => void }> = ({ onParentKeyDown }) => {
        const [value, setValue] = useState<string[]>([]);
        return (
            <div onKeyDown={onParentKeyDown}>
                <SearchableDropdown
                    label="Select courses"
                    id="test-courses"
                    value={value}
                    onChange={setValue}
                    options={['Calculus', 'Physics']}
                />
            </div>
        );
    };

    it('arrow keys move the active option and Enter toggles it', () => {
        render(<Harness />);
        const display = screen.getByRole('button', { name: /select courses: none selected/i });
        expect(display).toHaveAttribute('aria-expanded', 'false');
        fireEvent.click(display);

        const combobox = screen.getByRole('combobox', { name: 'Select courses' });
        expect(combobox).toHaveAttribute('aria-expanded', 'true');
        expect(combobox).toHaveAttribute('aria-controls', 'test-courses-listbox');

        // First ArrowDown lands on "Other", second on the first course.
        fireEvent.keyDown(combobox, { key: 'ArrowDown' });
        fireEvent.keyDown(combobox, { key: 'ArrowDown' });
        const calculus = screen.getByRole('option', { name: 'Calculus' });
        expect(combobox).toHaveAttribute('aria-activedescendant', calculus.id);
        expect(calculus).toHaveAttribute('aria-selected', 'false');

        fireEvent.keyDown(combobox, { key: 'Enter' });
        expect(screen.getByRole('option', { name: 'Calculus' })).toHaveAttribute('aria-selected', 'true');
        // Multi-select: the list stays open after picking.
        expect(screen.getByRole('listbox')).toBeInTheDocument();
    });

    it('Escape closes only the dropdown (not a parent modal) and refocuses the field', async () => {
        const onParentKeyDown = vi.fn();
        render(<Harness onParentKeyDown={onParentKeyDown} />);
        const display = screen.getByRole('button', { name: /select courses: none selected/i });
        fireEvent.click(display);
        const combobox = screen.getByRole('combobox', { name: 'Select courses' });

        fireEvent.keyDown(combobox, { key: 'Escape' });

        expect(screen.queryByRole('listbox')).toBeNull();
        expect(onParentKeyDown).not.toHaveBeenCalled();
        await waitFor(() => expect(document.activeElement).toBe(display));
    });
});
