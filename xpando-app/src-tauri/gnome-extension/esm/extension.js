// xpando focused window, for GNOME Shell 45 and later.
//
// GNOME gives other programs no way to ask which app has the focus, so xpando's Wayland engine
// cannot know which app you are typing in (phrases limited to some apps need that). This
// extension writes the focused window's class, title and process id to a small file in your
// private runtime folder ($XDG_RUNTIME_DIR/xpando/focused-window.json) whenever the focus or
// the title changes, and removes the file when it is turned off. Only your own user can read it.
// Nothing is sent anywhere. GNOME Shell 42 to 44 use ../legacy instead.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

const DIR = GLib.build_filenamev([GLib.get_user_runtime_dir(), 'xpando']);
const FILE = GLib.build_filenamev([DIR, 'focused-window.json']);

export default class XpandoFocus extends Extension {
    enable() {
        GLib.mkdir_with_parents(DIR, 0o700);
        this._window = null;
        this._titleId = 0;
        this._focusId = global.display.connect('notify::focus-window', () => this._focusChanged());
        this._focusChanged();
    }

    disable() {
        if (this._focusId) {
            global.display.disconnect(this._focusId);
            this._focusId = 0;
        }
        this._unwatch();
        try {
            Gio.File.new_for_path(FILE).delete(null);
        } catch (e) {
            // Already gone.
        }
    }

    _focusChanged() {
        this._unwatch();
        const window = global.display.focus_window;
        if (window) {
            this._window = window;
            this._titleId = window.connect('notify::title', () => this._write());
        }
        this._write();
    }

    _unwatch() {
        if (this._window && this._titleId)
            this._window.disconnect(this._titleId);
        this._window = null;
        this._titleId = 0;
    }

    _write() {
        const window = global.display.focus_window;
        const info = window
            ? {class: window.get_wm_class(), title: window.get_title(), pid: window.get_pid()}
            : {class: null, title: null, pid: null};
        try {
            Gio.File.new_for_path(FILE).replace_contents(
                new TextEncoder().encode(JSON.stringify(info)), null, false,
                Gio.FileCreateFlags.REPLACE_DESTINATION, null);
        } catch (e) {
            console.error(`xpando focused window: could not write ${FILE}: ${e}`);
        }
    }
}
