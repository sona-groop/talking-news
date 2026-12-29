# SPDX-License-Identifier: AGPL-3.0-or-later
# Talking News. Copyright (C) 2026 Carol and Josh (jhdrummer3).
{ lib, stdenv, gjs, gtk3, gobject-introspection, wrapGAppsHook3, gst_all_1, at-spi2-core, libsoup_3, glib-networking, librsvg
, gsettings-desktop-schemas, python3, espeak-ng, procps, piper-tts }:

stdenv.mkDerivation {
  pname = "talking-news";
  version = "1.2.2";
  src = lib.cleanSource ./.;
  nativeBuildInputs = [ wrapGAppsHook3 gobject-introspection ];
  buildInputs = [ gjs gtk3 at-spi2-core libsoup_3 glib-networking librsvg gsettings-desktop-schemas
    gst_all_1.gstreamer gst_all_1.gst-plugins-base gst_all_1.gst-plugins-good ];
  dontBuild = true;
  installPhase = ''
    runHook preInstall
    d=$out/share/talking-news
    mkdir -p $d/www $d/linux $out/bin
    cp www/news.js www/sounds.js www/graphics.js $d/www/
    cp linux/main.js linux/speak_helper.py linux/app_voices.py $d/linux/
    cat > $out/bin/talking-news <<SH
    #!${stdenv.shell}
    exec ${gjs}/bin/gjs $d/linux/main.js "\$@"
    SH
    chmod +x $out/bin/talking-news
    install -Dm644 data/org.sona.TalkingNews.desktop $out/share/applications/org.sona.TalkingNews.desktop
    install -Dm644 data/org.sona.TalkingNews.svg $out/share/icons/hicolor/scalable/apps/org.sona.TalkingNews.svg
    runHook postInstall
  '';
  preFixup = ''
    gappsWrapperArgs+=(--prefix PATH : ${lib.makeBinPath [ python3 espeak-ng procps gjs ]} --set-default TN_PIPER ${piper-tts}/bin/piper)
  '';
  meta = {
    description = "Talking News: daily news, weather, weather alerts and flight news, read aloud, for blind and sighted people";
    license = lib.licenses.agpl3Plus;
    mainProgram = "talking-news";
    platforms = lib.platforms.linux;
  };
}
