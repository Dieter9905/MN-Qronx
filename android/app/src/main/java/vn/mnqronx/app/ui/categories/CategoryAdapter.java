package vn.mnqronx.app.ui.categories;

import android.content.Context;
import android.view.LayoutInflater;
import android.view.ViewGroup;

import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;
import androidx.recyclerview.widget.RecyclerView;

import java.util.ArrayList;
import java.util.List;

import vn.mnqronx.app.R;
import vn.mnqronx.app.data.model.Category;
import vn.mnqronx.app.databinding.ItemCategoryBinding;
import vn.mnqronx.app.util.UiUtils;

public class CategoryAdapter extends RecyclerView.Adapter<CategoryAdapter.CategoryViewHolder> {
    public interface Listener {
        void onEdit(Category category);

        void onToggle(Category category, boolean active);
    }

    private final List<Category> items = new ArrayList<>();
    private final Listener listener;

    public CategoryAdapter(Listener listener) {
        this.listener = listener;
    }

    public void submit(List<Category> categories) {
        items.clear();
        if (categories != null) items.addAll(categories);
        notifyDataSetChanged();
    }

    @NonNull
    @Override
    public CategoryViewHolder onCreateViewHolder(@NonNull ViewGroup parent, int viewType) {
        ItemCategoryBinding binding = ItemCategoryBinding.inflate(
                LayoutInflater.from(parent.getContext()), parent, false);
        return new CategoryViewHolder(binding);
    }

    @Override
    public void onBindViewHolder(@NonNull CategoryViewHolder holder, int position) {
        holder.bind(items.get(position));
    }

    @Override
    public int getItemCount() {
        return items.size();
    }

    class CategoryViewHolder extends RecyclerView.ViewHolder {
        private final ItemCategoryBinding binding;

        CategoryViewHolder(@NonNull ItemCategoryBinding binding) {
            super(binding.getRoot());
            this.binding = binding;
        }

        void bind(Category category) {
            Context context = binding.getRoot().getContext();
            int color = UiUtils.color(category.displayColor(),
                    ContextCompat.getColor(context, R.color.brand_blue));

            binding.tvName.setText(category.displayName());
            binding.viewColor.setBackground(UiUtils.circle(color));

            String count = context.getString(R.string.category_task_count, category.taskCount);
            if (!category.isActive) {
                count = count + " • " + context.getString(R.string.category_hidden);
            }
            binding.tvCount.setText(count);
            binding.tvName.setAlpha(category.isActive ? 1f : 0.55f);
            binding.tvCount.setAlpha(category.isActive ? 1f : 0.7f);

            binding.switchActive.setOnCheckedChangeListener(null);
            binding.switchActive.setChecked(category.isActive);
            binding.switchActive.setContentDescription(context.getString(
                    category.isActive ? R.string.category_visible : R.string.category_hidden_msg));
            binding.switchActive.setOnCheckedChangeListener((button, checked) -> {
                if (checked != category.isActive) {
                    listener.onToggle(category, checked);
                }
            });

            binding.cardCategory.setOnClickListener(v -> listener.onEdit(category));
            binding.btnEdit.setOnClickListener(v -> listener.onEdit(category));
        }
    }
}
