package vn.mnqronx.app.data.model;

import com.google.gson.JsonElement;

public class ApiResponse<T> {
    public boolean success;
    public String message;
    public T data;
    public JsonElement errors;

    public boolean isOk() {
        return success && data != null;
    }
}
