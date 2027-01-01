#include <errno.h>
#include <stdio.h>
#include <sys/stat.h>

extern int ElectronMain(int argc, char **argv);

// Give Span its own linked executable identity for macOS Local Network privacy.
__attribute__((used)) static const char bundle_id[] = "dev.span.workspace";

int main(int argc, char **argv) {
  // Chromium subprocesses need all three standard descriptors even on GUI launch.
  FILE *streams[] = {stdin, stdout, stderr};
  struct stat status;
  for (int fd = 0; fd < 3; ++fd) {
    if (fstat(fd, &status) < 0 && errno == EBADF &&
        !freopen("/dev/null", fd == 0 ? "r" : "w", streams[fd]))
      return 1;
  }
  return ElectronMain(argc, argv);
}
