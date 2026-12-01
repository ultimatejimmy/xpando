xpando (portable)
=================

Unpack this folder anywhere and run xpando.exe. There is nothing to install.

What is in the folder
  xpando.exe          the phrase manager
  xpando-engine.exe   the program that types your phrases (xpando starts it for you)
  xpando.portable     an empty file that switches on portable mode - keep it next to xpando.exe
  xpando-data\        made on first run: your phrases, settings and the engine's files

Everything xpando keeps goes in xpando-data. It does not use your Windows user profile.
To move to another computer or back up, copy the whole folder. To remove xpando, quit it
(Settings > Expansion and search > Turn off and quit), then delete the folder.

Good to know
  - Closing the window does not stop expansion; the engine keeps running. Use
    "Turn off and quit" in Settings before you move or delete the folder.
  - If you also have the installed xpando (or espanso) running, turn one of them off, or
    both will expand your triggers.
  - "Start when I sign in" adds an entry to Windows' sign-in list that points at this
    folder. Turn it off before you delete the folder, and turn it on again if you move it.
  - xpando tells you when a new version is out. "Update now" downloads it, checks its
    signature, replaces the program files in this folder and restarts xpando. xpando-data
    is never touched. (The first time after an update, files ending in .old are left
    next to xpando.exe; xpando deletes them on its own.) If an update cannot be applied,
    nothing is changed; you can also unpack the new zip over this folder yourself.
  - Windows may show "Windows protected your PC" the first time: the app is not code-signed
    yet. Choose More info, then Run anyway.

https://github.com/ultimatejimmy/xpando
