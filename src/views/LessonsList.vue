<template>
  <div class="space-y-6 py-4 animate-fade-in-up">
    <div class="flex items-center justify-between mb-8">
      <div>
        <h1 class="text-2xl font-bold text-slate-900">Module Curriculum</h1>
        <p class="text-slate-500 text-sm">Organize and complete your learning goals</p>
      </div>
      <div class="flex space-x-2">
        <button class="p-2.5 bg-white border border-slate-200 rounded-xl text-slate-600 hover:bg-slate-50 transition-colors">
          <i class="pi pi-sort-alt"></i>
        </button>
      </div>
    </div>

    <DraggableList 
      :items="lessons" 
      :isCurrentItemExpanded="true"
    >
      <template #item="{ item }">
        <div 
          class="flex items-center justify-between p-4 cursor-pointer group"
          @click="$router.push(`/projects/${projectId}/lessons/${item.id}`)"
        >
          <div class="flex items-center space-x-4">
            <div 
              class="w-10 h-10 rounded-xl flex items-center justify-center transition-colors"
              :class="item.isCompleted ? 'bg-emerald-100 text-emerald-600' : 'bg-slate-100 text-slate-400'"
            >
              <i :class="item.isCompleted ? 'pi pi-check' : getIcon(item.type)"></i>
            </div>
            <div>
              <h4 class="font-bold text-slate-800">{{ item.title }}</h4>
              <p class="text-xs text-slate-400 flex items-center">
                <i class="pi pi-clock mr-1"></i> {{ item.duration }}
                <span class="mx-2">•</span>
                <span class="uppercase tracking-tighter text-[9px] font-bold">{{ item.type }}</span>
              </p>
            </div>
          </div>
          <i class="pi pi-chevron-right text-xs text-slate-300 group-hover:text-indigo-500 group-hover:translate-x-1 transition-all"></i>
        </div>
      </template>
    </DraggableList>
  </div>
</template>

<script setup>
import { ref, onMounted } from "vue";
import { useRoute } from "vue-router";
import courseService from "../services/courseService";
import DraggableList from "../components/common/DraggableList.vue";

const route = useRoute();
const projectId = route.params.projectId;
const lessons = ref([]);

function getIcon(type) {
  if (type === 'video') return 'pi pi-play-circle';
  if (type === 'quiz') return 'pi pi-question-circle';
  return 'pi pi-file-edit';
}

onMounted(async () => {
  lessons.value = await courseService.getLessonsByProjectId(projectId);
});
</script>
