# Tizen and sdb can report failure in the text even when the exit status is zero.
# Check both before launching an old package or waiting for a missing inspector.
tv_check_output() {
  tv_success="$1"
  shift
  if tv_output=$("$@" 2>&1); then
    # A device error can precede the CLI's success summary.
    if ! printf '%s\n' "$tv_output" | grep -Eiq '(install|launch) failed|failed to (install|launch)|cmd_ret:[[:space:]]*-[1-9]'; then
      if printf '%s\n' "$tv_output" | grep -Ei "$tv_success"; then return 0; fi
    fi
    tv_status=1
  else
    tv_status=$?
  fi
  printf 'TV command failed or did not confirm success (%s)\n%s\n' "$1" "$tv_output" >&2
  return "$tv_status"
}

tv_launch() {
  tv_check_output '^[.[:space:]]*successfully launched([[:space:]]|$)' \
    "$SDB" -s "$TV:26101" shell 0 execute "$APP_ID"
}
