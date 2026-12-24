import os

app = os.environ["APP"]
name = os.path.basename(app)

files = [app]
symlinks = {"Applications": "/Applications"}
volume_icon = f"{app}/Contents/Resources/icon.icns"
background = f"{os.environ['WORK']}/disk.png"
window_rect = ((240, 180), (600, 400))
icon_size = 112
text_size = 13
icon_locations = {name: (160, 140), "Applications": (440, 140)}
format = "ULMO"
