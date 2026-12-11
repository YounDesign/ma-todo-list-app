package fr.youndesign.pkm;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.widget.RemoteViews;

/**
 * Widget d'écran d'accueil : deux boutons qui ouvrent l'app sur « note rapide » ou « journal ».
 * Les ressources sont retrouvées par leur nom (pas de classe R) : ça marche quel que soit le namespace du projet.
 */
public class QuickNoteWidget extends AppWidgetProvider {

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        String pkg = context.getPackageName();
        int layout = context.getResources().getIdentifier("widget_quick", "layout", pkg);
        int idNote = context.getResources().getIdentifier("w_note", "id", pkg);
        int idJournal = context.getResources().getIdentifier("w_journal", "id", pkg);
        if (layout == 0) {
            return;
        }
        for (int id : ids) {
            RemoteViews views = new RemoteViews(pkg, layout);
            views.setOnClickPendingIntent(idNote, open(context, "youndesign://note", 1));
            views.setOnClickPendingIntent(idJournal, open(context, "youndesign://journal", 2));
            manager.updateAppWidget(id, views);
        }
    }

    private PendingIntent open(Context context, String uri, int code) {
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(uri));
        intent.setPackage(context.getPackageName());
        intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(context, code, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
}
