package com.audora.player;

import org.schabi.newpipe.extractor.Image;
import org.schabi.newpipe.extractor.InfoItem;
import org.schabi.newpipe.extractor.MediaFormat;
import org.schabi.newpipe.extractor.NewPipe;
import org.schabi.newpipe.extractor.ServiceList;
import org.schabi.newpipe.extractor.downloader.Downloader;
import org.schabi.newpipe.extractor.downloader.Request;
import org.schabi.newpipe.extractor.downloader.Response;
import org.schabi.newpipe.extractor.exceptions.ReCaptchaException;
import org.schabi.newpipe.extractor.localization.ContentCountry;
import org.schabi.newpipe.extractor.localization.Localization;
import org.schabi.newpipe.extractor.search.SearchExtractor;
import org.schabi.newpipe.extractor.services.youtube.linkHandler.YoutubeSearchQueryHandlerFactory;
import org.schabi.newpipe.extractor.stream.AudioStream;
import org.schabi.newpipe.extractor.stream.DeliveryMethod;
import org.schabi.newpipe.extractor.stream.StreamInfo;
import org.schabi.newpipe.extractor.stream.StreamInfoItem;
import org.schabi.newpipe.extractor.stream.StreamType;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Recherche et telechargement YouTube directement sur le telephone (sans le PC), avec
 * NewPipe Extractor (GPL v3). Le son est enregistre tel que YouTube le fournit (AAC en .m4a
 * de preference) : c'est une version "provisoire", que le PC remplacera a la synchro suivante
 * par son MP3 qualite maximale (decoupe, pochette, paroles...).
 *
 * Aucune dependance Android ici : la classe se teste aussi sur PC.
 */
public final class YouTube {
    private YouTube() {}

    private static final String USER_AGENT =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0";
    private static final int CHUNK = 1024 * 1024;  // YouTube ralentit les gros morceaux : on lit par tranches
    private static final Pattern VIDEO_ID = Pattern.compile("(?:v=|youtu\\.be/|shorts/)([\\w-]{11})");
    private static boolean ready;

    /** Resultat de recherche. */
    public static final class Result {
        public String id, title, uploader, thumb;
        public long duration;
    }

    /** Piste audio a telecharger. */
    public static final class Audio {
        public String id, title, uploader, url, ext, thumb;
        public long duration;
        public int bitrate;
    }

    public interface Progress {
        /** @return false pour annuler */
        boolean onProgress(long done, long total);
    }

    private static synchronized void init() {
        if (ready) return;
        NewPipe.init(new Net(), new Localization("fr", "FR"), new ContentCountry("FR"));
        ready = true;
    }

    public static String videoId(String text) {
        if (text == null) return null;
        Matcher m = VIDEO_ID.matcher(text);
        if (m.find()) return m.group(1);
        return text.matches("[\\w-]{11}") ? text : null;
    }

    public static List<Result> search(String query) throws Exception {
        init();
        SearchExtractor search = ServiceList.YouTube.getSearchExtractor(query,
                Collections.singletonList(YoutubeSearchQueryHandlerFactory.VIDEOS), "");
        search.fetchPage();
        List<Result> results = new ArrayList<>();
        for (InfoItem item : search.getInitialPage().getItems()) {
            if (!(item instanceof StreamInfoItem)) continue;
            StreamInfoItem s = (StreamInfoItem) item;
            if (s.getStreamType() != StreamType.VIDEO_STREAM || s.isShortFormContent()) continue;
            Result r = new Result();
            r.id = videoId(s.getUrl());
            if (r.id == null) continue;
            r.title = s.getName();
            r.uploader = s.getUploaderName();
            r.duration = s.getDuration();
            r.thumb = "https://i.ytimg.com/vi/" + r.id + "/mqdefault.jpg";
            results.add(r);
            if (results.size() >= 20) break;
        }
        return results;
    }

    /** Meilleure piste audio telechargeable d'un seul tenant (AAC .m4a de preference). */
    public static Audio audio(String videoId) throws Exception {
        init();
        StreamInfo info = StreamInfo.getInfo(ServiceList.YouTube, "https://www.youtube.com/watch?v=" + videoId);
        AudioStream best = null;
        for (AudioStream a : info.getAudioStreams()) {
            if (a.getDeliveryMethod() != DeliveryMethod.PROGRESSIVE_HTTP || !a.isUrl()) continue;
            if (a.getAudioTrackType() != null && a.getAudioTrackType().name().equals("DUBBED")) continue;
            if (best == null || better(a, best)) best = a;
        }
        if (best == null) throw new IOException("Aucune piste audio téléchargeable pour cette vidéo.");
        Audio audio = new Audio();
        audio.id = videoId;
        audio.title = info.getName();
        audio.uploader = info.getUploaderName();
        audio.duration = info.getDuration();
        audio.url = best.getContent();
        audio.bitrate = best.getAverageBitrate();
        audio.ext = best.getFormat() == MediaFormat.M4A ? "m4a" : best.getFormat() == MediaFormat.WEBMA_OPUS ? "opus.webm" : "webm";
        audio.thumb = bestThumb(info.getThumbnails(), videoId);
        return audio;
    }

    private static boolean better(AudioStream a, AudioStream b) {
        boolean aM4a = a.getFormat() == MediaFormat.M4A, bM4a = b.getFormat() == MediaFormat.M4A;
        if (aM4a != bM4a) return aM4a;  // AAC : lu partout, et par le lecteur de l'appli
        return a.getAverageBitrate() > b.getAverageBitrate();
    }

    private static String bestThumb(List<Image> images, String videoId) {
        Image best = null;
        for (Image i : images) if (best == null || i.getHeight() > best.getHeight()) best = i;
        return best != null ? best.getUrl() : "https://i.ytimg.com/vi/" + videoId + "/hqdefault.jpg";
    }

    /** Telecharge par tranches dans dest (via un fichier .part). */
    public static void download(String url, File dest, Progress progress) throws IOException {
        File part = new File(dest.getPath() + ".part");
        long total = -1, done = 0;
        try (OutputStream out = new FileOutputStream(part)) {
            byte[] buf = new byte[65536];
            while (total < 0 || done < total) {
                HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
                c.setConnectTimeout(20000);
                c.setReadTimeout(30000);
                c.setRequestProperty("User-Agent", USER_AGENT);
                c.setRequestProperty("Range", "bytes=" + done + "-" + (done + CHUNK - 1));
                try {
                    int code = c.getResponseCode();
                    if (code != 206 && code != 200) throw new IOException("YouTube refuse le téléchargement (" + code + ")");
                    if (code == 200) {
                        total = c.getContentLengthLong();  // pas de tranches : tout d'un coup
                    } else {
                        String range = c.getHeaderField("Content-Range");  // "bytes 0-1048575/3456789"
                        total = Long.parseLong(range.substring(range.lastIndexOf('/') + 1));
                    }
                    try (InputStream in = c.getInputStream()) {
                        int n;
                        while ((n = in.read(buf)) > 0) {
                            out.write(buf, 0, n);
                            done += n;
                            if (progress != null && !progress.onProgress(done, total)) throw new IOException("Annulé");
                        }
                    }
                    if (code == 200) break;
                } finally {
                    c.disconnect();
                }
            }
        } catch (IOException e) {
            part.delete();
            throw e;
        }
        if (dest.exists()) dest.delete();
        if (!part.renameTo(dest)) throw new IOException("Écriture impossible : " + dest);
    }

    /** Petit fichier (pochette). */
    public static byte[] fetch(String url) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(20000);
        c.setRequestProperty("User-Agent", USER_AGENT);
        try (InputStream in = c.getInputStream(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            return out.toByteArray();
        } finally {
            c.disconnect();
        }
    }

    /** Acces reseau de NewPipe Extractor. */
    private static final class Net extends Downloader {
        @Override
        public Response execute(Request request) throws IOException, ReCaptchaException {
            HttpURLConnection c = (HttpURLConnection) new URL(request.url()).openConnection();
            c.setConnectTimeout(20000);
            c.setReadTimeout(30000);
            c.setInstanceFollowRedirects(true);
            c.setRequestMethod(request.httpMethod());
            c.setRequestProperty("User-Agent", USER_AGENT);
            for (Map.Entry<String, List<String>> h : request.headers().entrySet()) {
                c.setRequestProperty(h.getKey(), String.join(", ", h.getValue()));
            }
            byte[] data = request.dataToSend();
            if (data != null) {
                c.setDoOutput(true);
                try (OutputStream out = c.getOutputStream()) {
                    out.write(data);
                }
            }
            try {
                int code = c.getResponseCode();
                InputStream in = code >= 400 ? c.getErrorStream() : c.getInputStream();
                String body = "";
                if (in != null) {
                    try (InputStream stream = in; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                        byte[] buf = new byte[16384];
                        int n;
                        while ((n = stream.read(buf)) > 0) out.write(buf, 0, n);
                        body = out.toString("UTF-8");
                    }
                }
                if (code == 429) {
                    throw new ReCaptchaException("YouTube demande une pause", request.url());
                }
                return new Response(code, c.getResponseMessage(), c.getHeaderFields(), body, c.getURL().toString());
            } finally {
                c.disconnect();
            }
        }
    }
}
