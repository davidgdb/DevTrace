# Renders the README reveal-box GIF. Requires vhs (brew install vhs).
# Run from repo root: vhs assets/devtrace-init.tape
Output assets/devtrace-init.gif

Set Shell zsh
Set FontSize 15
Set Width 1200
Set Height 720
Set Padding 14
Set Theme "Catppuccin Mocha"
Set TypingSpeed 60ms

Hide
Type "cd ~/Documents/DevTrace && clear"
Enter
Sleep 1s
Show

Sleep 800ms
# @latest forces registry resolution — plain npx inside this repo resolves to the
# local (unlinked) package and fails with "devtrace: command not found"
Type "npx @devtrace-ai/cli@latest init"
Sleep 600ms
Enter

Wait+Screen@60s /Setup complete/
Sleep 7s
