<script setup lang="ts">
import TextPage from './TextPage.vue';
</script>

<template>
  <TextPage title="Licenses">
    <p>
      CTR Web is free software under the <a href="licenses/LICENSE-GPL-3.0.txt">GNU General Public License v3.0</a>.
      Source code: <a href="https://github.com/Dowdow/ctr">github.com/Dowdow/ctr</a>.
    </p>
    <p>
      Unofficial fan project, not affiliated with or endorsed by the owners of Crash Team Racing, which is a trademark
      of its respective owners. No game data is included or served: each player loads their own disc image in their
      browser.
    </p>
    <h2 class="title text-heading">Components</h2>
    <ul class="flex list-disc flex-col gap-2 pl-5">
      <li>
        <a href="https://github.com/CTR-tools/ctr-native">CTR Native</a> (GPL-3.0), the game engine, built on
        <a href="https://github.com/CTR-tools/CTR-ModSDK">CTR-ModSDK</a>. It includes SDL3, PsyCross derivatives and
        other components: see <a href="licenses/ctr-native-THIRD_PARTY_NOTICES.md">its third-party notices</a>.
      </li>
      <li>
        <a href="https://emscripten.org">Emscripten</a> runtime and the libraries it links into the WebAssembly build
        (musl libc, LLVM compiler-rt and libc++): MIT / University of Illinois NCSA and Apache-2.0 with LLVM exception.
      </li>
      <li>Server: Rust crates listed with their licenses in <a href="licenses/rust-crates.txt">rust-crates.txt</a>.</li>
      <li>
        Page: <a href="https://vuejs.org">Vue</a> (<a href="licenses/LICENSE-vue.txt">MIT</a>) and the base styles of
        <a href="https://tailwindcss.com">Tailwind CSS</a> (<a href="licenses/LICENSE-tailwindcss.txt">MIT</a>).
      </li>
      <li>
        Controller icons: <a href="https://kenney.nl/assets/input-prompts">Kenney Input Prompts</a>,
        <a href="icons/LICENSE-kenney.txt">CC0</a>.
      </li>
    </ul>
  </TextPage>
</template>
