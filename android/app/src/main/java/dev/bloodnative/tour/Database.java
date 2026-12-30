package dev.bloodnative.tour;

import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteConstraintException;
import android.database.sqlite.SQLiteCursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteException;
import android.database.sqlite.SQLiteProgram;
import android.database.sqlite.SQLiteStatement;
import android.util.Base64;
import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

final class Database implements AutoCloseable {
    private final File file;
    private final Engine engine;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();

    Database(Context context, Engine engine) {
        file = context.getDatabasePath("blood-native.sqlite");
        this.engine = engine;
    }

    boolean call(int token, String module, String method, JSONArray args) {
        boolean batch = "batch".equals(method);
        if (!"sqlite".equals(module) || (!batch && !"execute".equals(method))) return false;
        worker.execute(() -> {
            try {
                if (batch && (args.length() != 1 || args.optJSONArray(0) == null || args.getJSONArray(0).length() == 0))
                    throw new IllegalArgumentException();
                File parent = file.getParentFile();
                if (parent == null || Files.isSymbolicLink(file.toPath()) ||
                    !new File(parent.getCanonicalFile(), file.getName()).equals(file.getCanonicalFile()))
                    throw new IOException();
                try (SQLiteDatabase db = SQLiteDatabase.openOrCreateDatabase(file, null)) {
                    db.setForeignKeyConstraintsEnabled(true);
                    String result = batch ? transaction(db, args.getJSONArray(0)) : execute(db, args).toString();
                    engine.reply(token, true, 200, result);
                }
            } catch (SQLiteConstraintException e) {
                engine.reply(token, false, 409, "Constraint failed");
            } catch (IllegalArgumentException | JSONException e) {
                engine.reply(token, false, 400, "Invalid statement, arguments or result");
            } catch (SQLiteException e) {
                if (e.getClass() == SQLiteException.class)
                    engine.reply(token, false, 400, "Invalid statement, arguments or result");
                else engine.reply(token, false, 500, "Database unavailable");
            } catch (IOException | RuntimeException e) {
                engine.reply(token, false, 500, "Database unavailable");
            }
        });
        return true;
    }

    private static String validate(String sql, int count) {
        int first = 0;
        while (first < sql.length() && Character.isLetter(sql.charAt(first))) first++;
        String verb = sql.substring(0, first).toUpperCase(Locale.ROOT);
        if (!verb.matches("SELECT|INSERT|REPLACE|DELETE|UPDATE|CREATE|DROP|ALTER"))
            throw new IllegalArgumentException();
        char quote = 0;
        int parameters = 0;
        for (int i = 0; i < sql.length(); i++) {
            char c = sql.charAt(i);
            char next = i + 1 < sql.length() ? sql.charAt(i + 1) : 0;
            if (quote != 0) {
                if (c == quote && next == quote && quote != ']') i++;
                else if (c == quote) quote = 0;
            } else if (c == '\'' || c == '"' || c == '`' || c == '[') {
                quote = c == '[' ? ']' : c;
            } else if (c == '?') {
                if (Character.isDigit(next)) throw new IllegalArgumentException();
                parameters++;
            } else if ((c == ';' && next != 0) || (c == '-' && next == '-') ||
                       (c == '/' && next == '*') || c == ':' || c == '$' || c == '@') {
                throw new IllegalArgumentException();
            }
        }
        if (quote != 0 || parameters != count) throw new IllegalArgumentException();
        return verb;
    }

    private static Object[] arguments(JSONArray args) throws JSONException {
        Object[] values = new Object[args.length()];
        for (int i = 0; i < values.length; i++) {
            Object value = args.get(i);
            if (value == JSONObject.NULL) value = null;
            else if (value instanceof Boolean) value = ((Boolean) value) ? 1L : 0L;
            else if (value instanceof JSONObject) {
                JSONObject blob = (JSONObject) value;
                if (blob.length() != 1 || !(blob.opt("base64") instanceof String)) throw new IllegalArgumentException();
                String encoded = blob.getString("base64");
                value = Base64.decode(encoded, Base64.NO_WRAP);
                if (!encoded.equals(Base64.encodeToString((byte[]) value, Base64.NO_WRAP)))
                    throw new IllegalArgumentException();
            } else if (!(value instanceof String || value instanceof Integer || value instanceof Long ||
                         (value instanceof Double && Double.isFinite((Double) value)))) {
                throw new IllegalArgumentException();
            }
            values[i] = value;
        }
        return values;
    }

    private static void bind(SQLiteProgram statement, Object[] values) {
        for (int i = 0; i < values.length; i++) {
            Object value = values[i];
            if (value == null) statement.bindNull(i + 1);
            else if (value instanceof byte[]) statement.bindBlob(i + 1, (byte[]) value);
            else if (value instanceof String) statement.bindString(i + 1, (String) value);
            else if (value instanceof Double) statement.bindDouble(i + 1, (Double) value);
            else statement.bindLong(i + 1, ((Number) value).longValue());
        }
    }

    private static Object column(Cursor cursor, int index) throws JSONException {
        switch (cursor.getType(index)) {
            case Cursor.FIELD_TYPE_INTEGER: return cursor.getLong(index);
            case Cursor.FIELD_TYPE_FLOAT: return cursor.getDouble(index);
            case Cursor.FIELD_TYPE_STRING: return cursor.getString(index);
            case Cursor.FIELD_TYPE_BLOB:
                return new JSONObject().put("base64", Base64.encodeToString(cursor.getBlob(index), Base64.NO_WRAP));
            default: return JSONObject.NULL;
        }
    }

    private static String transaction(SQLiteDatabase db, JSONArray commands) throws JSONException {
        JSONArray results = new JSONArray();
        db.beginTransactionNonExclusive();
        Throwable failure = null;
        try {
            for (int i = 0; i < commands.length(); i++)
                results.put(execute(db, commands.getJSONArray(i)));
            String body = results.toString();
            if (body == null) throw new IllegalArgumentException();
            db.setTransactionSuccessful();
            return body;
        } catch (Throwable error) {
            failure = error;
            throw error;
        } finally {
            try { db.endTransaction(); }
            catch (RuntimeException cleanup) {
                if (failure == null) throw cleanup;
                failure.addSuppressed(cleanup);
            }
        }
    }

    private static JSONObject execute(SQLiteDatabase db, JSONArray args) throws JSONException {
        if (args.length() != 2 || !(args.opt(0) instanceof String) || args.optJSONArray(1) == null)
            throw new IllegalArgumentException();
        String source = args.getString(0);
        if (source.indexOf(0) >= 0) throw new IllegalArgumentException();
        String sql = source.trim();
        Object[] values = arguments(args.getJSONArray(1));
        String verb = validate(sql, values.length);
        JSONArray columns = new JSONArray();
        JSONArray rows = new JSONArray();
        int changes = 0;
        if (verb.equals("SELECT")) {
            try (Cursor cursor = db.rawQueryWithFactory((database, driver, table, program) -> {
                bind(program, values);
                return new SQLiteCursor(driver, table, program);
            }, sql, null, null)) {
                for (String name : cursor.getColumnNames()) columns.put(name);
                while (cursor.moveToNext()) {
                    JSONArray row = new JSONArray();
                    for (int i = 0; i < columns.length(); i++) row.put(column(cursor, i));
                    rows.put(row);
                }
            }
        } else {
            try (SQLiteStatement statement = db.compileStatement(sql)) {
                bind(statement, values);
                if (verb.matches("CREATE|DROP|ALTER")) statement.execute();
                else changes = statement.executeUpdateDelete();
            }
        }
        return new JSONObject().put("columns", columns).put("rows", rows).put("changes", changes);
    }

    public void close() {
        worker.shutdown();
    }
}
