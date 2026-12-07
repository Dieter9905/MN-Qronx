package vn.mnqronx.app.ui.tasks;

import android.content.Context;
import android.graphics.Paint;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;

import androidx.annotation.NonNull;
import androidx.appcompat.widget.PopupMenu;
import androidx.core.content.ContextCompat;
import androidx.recyclerview.widget.RecyclerView;

import java.util.ArrayList;
import java.util.List;

import vn.mnqronx.app.R;
import vn.mnqronx.app.data.model.Category;
import vn.mnqronx.app.data.model.Task;
import vn.mnqronx.app.databinding.ItemTaskBinding;
import vn.mnqronx.app.util.DateUtils;
import vn.mnqronx.app.util.UiUtils;

public class TaskAdapter extends RecyclerView.Adapter<TaskAdapter.TaskViewHolder> {
    public interface Listener {
        void onOpen(Task task);

        void onToggle(Task task);

        void onEdit(Task task);

        void onDelete(Task task);
    }

    private final List<Task> items = new ArrayList<>();
    private final Listener listener;

    public TaskAdapter(Listener listener) {
        this.listener = listener;
    }

    public void submit(List<Task> tasks) {
        items.clear();
        if (tasks != null) items.addAll(tasks);
        notifyDataSetChanged();
    }

    @NonNull
    @Override
    public TaskViewHolder onCreateViewHolder(@NonNull ViewGroup parent, int viewType) {
        ItemTaskBinding binding = ItemTaskBinding.inflate(
                LayoutInflater.from(parent.getContext()), parent, false);
        return new TaskViewHolder(binding);
    }

    @Override
    public void onBindViewHolder(@NonNull TaskViewHolder holder, int position) {
        holder.bind(items.get(position));
    }

    @Override
    public int getItemCount() {
        return items.size();
    }

    class TaskViewHolder extends RecyclerView.ViewHolder {
        private final ItemTaskBinding binding;

        TaskViewHolder(@NonNull ItemTaskBinding binding) {
            super(binding.getRoot());
            this.binding = binding;
        }

        void bind(Task task) {
            Context context = binding.getRoot().getContext();
            binding.tvTitle.setText(task.safeTitle());
            binding.tvDue.setText(DateUtils.dueLabel(task.dueAt));

            int titleFlags = binding.tvTitle.getPaintFlags();
            if (task.isCompleted() || task.isCancelled()) {
                titleFlags |= Paint.STRIKE_THRU_TEXT_FLAG;
                binding.tvTitle.setTextColor(ContextCompat.getColor(context, R.color.text_muted));
            } else {
                titleFlags &= ~Paint.STRIKE_THRU_TEXT_FLAG;
                binding.tvTitle.setTextColor(ContextCompat.getColor(context, R.color.text_primary));
            }
            binding.tvTitle.setPaintFlags(titleFlags);

            Category category = task.categoryInfo();
            if (category == null) {
                binding.tvCategory.setText(R.string.no_category);
                binding.tvCategory.setTextColor(ContextCompat.getColor(context, R.color.text_muted));
            } else {
                binding.tvCategory.setText("● " + category.displayName());
                binding.tvCategory.setTextColor(UiUtils.color(
                        category.displayColor(),
                        ContextCompat.getColor(context, R.color.brand_blue)));
            }

            int dueColor;
            if (task.isCompleted() || task.isCancelled()) {
                dueColor = ContextCompat.getColor(context, R.color.text_muted);
            } else if (DateUtils.isPast(task.dueAt)) {
                dueColor = ContextCompat.getColor(context, R.color.danger);
            } else if (DateUtils.isToday(task.dueAt)) {
                dueColor = ContextCompat.getColor(context, R.color.warning);
            } else {
                dueColor = ContextCompat.getColor(context, R.color.text_secondary);
            }
            binding.tvDue.setTextColor(dueColor);

            UiUtils.priorityPill(context, binding.tvPriority, task.priority);

            if (task.isCompleted()) {
                binding.btnToggle.setImageResource(R.drawable.ic_check_circle);
                binding.btnToggle.setColorFilter(ContextCompat.getColor(context, R.color.success));
                binding.cardTask.setAlpha(0.82f);
            } else if (task.isCancelled()) {
                binding.btnToggle.setImageResource(R.drawable.ic_warning);
                binding.btnToggle.setColorFilter(ContextCompat.getColor(context, R.color.danger));
                binding.cardTask.setAlpha(0.72f);
            } else {
                binding.btnToggle.setImageResource(R.drawable.ic_circle_outline);
                binding.btnToggle.setColorFilter(ContextCompat.getColor(context, R.color.text_muted));
                binding.cardTask.setAlpha(1f);
            }

            binding.cardTask.setOnClickListener(v -> listener.onOpen(task));
            binding.btnToggle.setOnClickListener(v -> {
                if (!task.isCancelled()) listener.onToggle(task);
            });
            binding.btnMore.setOnClickListener(v -> showMenu(v, task));
        }

        private void showMenu(View anchor, Task task) {
            PopupMenu popup = new PopupMenu(anchor.getContext(), anchor);
            popup.inflate(R.menu.menu_task_item);
            if (task.isCompleted()) {
                popup.getMenu().findItem(R.id.action_toggle_item).setTitle(R.string.reopen);
            }
            popup.getMenu().findItem(R.id.action_toggle_item).setVisible(!task.isCancelled());
            popup.setOnMenuItemClickListener(item -> {
                int id = item.getItemId();
                if (id == R.id.action_edit_item) {
                    listener.onEdit(task);
                    return true;
                }
                if (id == R.id.action_toggle_item) {
                    listener.onToggle(task);
                    return true;
                }
                if (id == R.id.action_delete_item) {
                    listener.onDelete(task);
                    return true;
                }
                return false;
            });
            popup.show();
        }
    }
}
