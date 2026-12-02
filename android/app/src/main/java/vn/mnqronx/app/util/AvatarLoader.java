package vn.mnqronx.app.util;

import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;

import com.bumptech.glide.Glide;
import com.bumptech.glide.load.DataSource;
import com.bumptech.glide.load.engine.GlideException;
import com.bumptech.glide.request.RequestListener;
import com.bumptech.glide.request.target.Target;
import com.google.android.material.imageview.ShapeableImageView;

import android.graphics.drawable.Drawable;

public final class AvatarLoader {
    private AvatarLoader() {
    }

    public static void load(@NonNull ShapeableImageView image,
                            @NonNull TextView fallback,
                            @Nullable String url,
                            @Nullable String name) {
        fallback.setText(UiUtils.initial(name));
        fallback.setVisibility(TextView.VISIBLE);
        image.setImageDrawable(null);

        if (url == null || url.trim().isEmpty()) return;

        Glide.with(image)
                .load(url)
                .circleCrop()
                .listener(new RequestListener<Drawable>() {
                    @Override
                    public boolean onLoadFailed(@Nullable GlideException e, Object model,
                                                @NonNull Target<Drawable> target,
                                                boolean isFirstResource) {
                        fallback.setVisibility(TextView.VISIBLE);
                        return false;
                    }

                    @Override
                    public boolean onResourceReady(@NonNull Drawable resource, @NonNull Object model,
                                                   @NonNull Target<Drawable> target,
                                                   @NonNull DataSource dataSource,
                                                   boolean isFirstResource) {
                        fallback.setVisibility(TextView.GONE);
                        return false;
                    }
                })
                .into(image);
    }
}
