import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import { Splitter } from './splitter';

describe('Splitter', () => {
  let fixture: ComponentFixture<Splitter>;
  let host: HTMLElement;
  let resized: number[];
  let committed: number[];

  beforeEach(async () => {
    fixture = TestBed.createComponent(Splitter);
    fixture.componentRef.setInput('value', 340);
    fixture.componentRef.setInput('min', 280);
    fixture.componentRef.setInput('max', 640);
    fixture.componentRef.setInput('defaultValue', 340);
    fixture.componentRef.setInput('label', 'Resize the treatments panel');
    host = fixture.nativeElement as HTMLElement;
    // jsdom has no pointer capture.
    host.setPointerCapture = () => undefined;
    resized = [];
    committed = [];
    fixture.componentInstance.resized.subscribe((width) => resized.push(width));
    fixture.componentInstance.committed.subscribe((width) => committed.push(width));
    document.body.append(host);
    await fixture.whenStable();
  });

  afterEach(() => {
    host.remove();
  });

  const pointer = (type: string, clientX: number, button = 0): MouseEvent => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, button });
    host.dispatchEvent(event);
    return event;
  };
  const press = (name: string, shiftKey = false): KeyboardEvent => {
    const event = new KeyboardEvent('keydown', {
      key: name,
      shiftKey,
      bubbles: true,
      cancelable: true,
    });
    host.dispatchEvent(event);
    return event;
  };

  it('is a vertical separator with its width and bounds, reached with Tab', () => {
    expect(host.getAttribute('role')).toBe('separator');
    expect(host.getAttribute('aria-orientation')).toBe('vertical');
    expect(host.getAttribute('aria-label')).toBe('Resize the treatments panel');
    expect(host.getAttribute('aria-valuenow')).toBe('340');
    expect(host.getAttribute('aria-valuemin')).toBe('280');
    expect(host.getAttribute('aria-valuemax')).toBe('640');
    expect(host.tabIndex).toBe(0);
  });

  it('widens the pane on its right when dragged left, within bounds, and keeps the width dropped', () => {
    expect(pointer('pointerdown', 800).defaultPrevented).toBe(true);
    pointer('pointermove', 760);
    pointer('pointermove', 100);
    pointer('pointermove', 790);
    expect(resized).toEqual([380, 640, 350]);
    expect(committed).toEqual([]);
    expect(document.documentElement.style.cursor).toBe('col-resize');
    pointer('pointerup', 790);
    expect(committed).toEqual([350]);
    expect(document.documentElement.style.cursor).toBe('');
    // Moving without a drag does nothing.
    pointer('pointermove', 700);
    expect(resized).toHaveLength(3);
  });

  it('keeps the last width when the drag is taken away', () => {
    pointer('pointerdown', 800);
    pointer('pointermove', 900);
    pointer('pointercancel', 0);
    expect(committed).toEqual([280]);
  });

  it('ignores other buttons', () => {
    pointer('pointerdown', 800, 2);
    pointer('pointermove', 700);
    expect(resized).toEqual([]);
  });

  it('moves with the arrow keys, further with Shift, and to its bounds with Home and End', () => {
    expect(press('ArrowLeft').defaultPrevented).toBe(true);
    press('ArrowRight');
    press('ArrowLeft', true);
    press('Home');
    press('End');
    expect(press('a').defaultPrevented).toBe(false);
    expect(committed).toEqual([356, 324, 404, 640, 280]);
  });

  it('goes back to its default width on a double click', () => {
    fixture.componentRef.setInput('value', 500);
    host.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(committed).toEqual([340]);
  });
});
