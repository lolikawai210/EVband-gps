package com.motoband.gps;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;

/** Saves a picture to the gallery, or another file to Downloads. */
@CapacitorPlugin(name = "FileSaver")
public class FileSaverPlugin extends Plugin {

    @PluginMethod
    public void save(PluginCall call) {
        String data = call.getString("data");
        String type = call.getString("type", "application/octet-stream");
        // Only a plain file name, never a path
        String name = new File(call.getString("name", "evband")).getName();
        if (data == null) {
            call.reject("No data");
            return;
        }
        try {
            byte[] bytes = Base64.decode(data, Base64.DEFAULT);
            String place;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                place = store(bytes, name, type);
            } else {
                share(bytes, name, type);
                place = "share";
            }
            JSObject result = new JSObject();
            result.put("place", place);
            call.resolve(result);
        } catch (Exception e) {
            call.reject("Could not save the file", e);
        }
    }

    /** Android 10 and later: no permission needed for files the app makes itself. */
    private String store(byte[] bytes, String name, String type) throws IOException {
        boolean image = type.startsWith("image/");
        Uri folder = image ? MediaStore.Images.Media.EXTERNAL_CONTENT_URI : MediaStore.Downloads.EXTERNAL_CONTENT_URI;
        String dir = image ? Environment.DIRECTORY_PICTURES : Environment.DIRECTORY_DOWNLOADS;
        ContentValues info = new ContentValues();
        info.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
        info.put(MediaStore.MediaColumns.MIME_TYPE, type);
        info.put(MediaStore.MediaColumns.RELATIVE_PATH, dir + "/EVband");
        ContentResolver resolver = getContext().getContentResolver();
        Uri uri = resolver.insert(folder, info);
        if (uri == null) throw new IOException("insert");
        try (OutputStream out = resolver.openOutputStream(uri)) {
            if (out == null) throw new IOException("open");
            out.write(bytes);
        } catch (IOException e) {
            resolver.delete(uri, null, null);
            throw e;
        }
        return image ? "gallery" : "downloads";
    }

    /** Older Android: let the rider pick where it goes. */
    private void share(byte[] bytes, String name, String type) throws IOException {
        File file = new File(getContext().getCacheDir(), name);
        try (FileOutputStream out = new FileOutputStream(file)) {
            out.write(bytes);
        }
        Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", file);
        Intent send = new Intent(Intent.ACTION_SEND)
            .setType(type)
            .putExtra(Intent.EXTRA_STREAM, uri)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        getActivity().startActivity(Intent.createChooser(send, null));
    }
}
