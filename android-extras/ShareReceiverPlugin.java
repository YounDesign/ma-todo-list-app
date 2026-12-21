package fr.younote.app;

import android.content.Intent;
import android.net.Uri;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Reçoit ce que les autres applications partagent vers YouNote (texte, lien, image)
 * et le transmet à l'application web : au démarrage (getShared) ou pendant qu'elle tourne (événement « shared »).
 */
@CapacitorPlugin(name = "ShareReceiver")
public class ShareReceiverPlugin extends Plugin {

    private JSObject read(Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) {
            return null;
        }
        JSObject item = new JSObject();
        String type = intent.getType();
        String text = intent.getStringExtra(Intent.EXTRA_TEXT);
        String subject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
        Uri uri = intent.getParcelableExtra(Intent.EXTRA_STREAM);
        item.put("type", type == null ? "" : type);
        item.put("text", text == null ? "" : text);
        item.put("subject", subject == null ? "" : subject);
        item.put("uri", uri == null ? "" : uri.toString());
        return item;
    }

    @PluginMethod
    public void getShared(PluginCall call) {
        Intent intent = getActivity().getIntent();
        JSObject item = read(intent);
        JSObject result = new JSObject();
        result.put("shared", item != null);
        if (item != null) {
            result.put("item", item);
            intent.setAction(Intent.ACTION_MAIN); // consommé : pas d'import en double
        }
        call.resolve(result);
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        JSObject item = read(intent);
        if (item != null) {
            notifyListeners("shared", item, true);
            intent.setAction(Intent.ACTION_MAIN);
        }
    }
}
