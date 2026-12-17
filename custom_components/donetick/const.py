"""Constants for the Donetick integration."""
DOMAIN = "donetick"
TODO_STORAGE_KEY = f"{DOMAIN}_items"

CONF_URL = "url"
CONF_TOKEN = "token"
CONF_SHOW_DUE_IN = "show_due_in"
CONF_SHOW_NO_DUE_DATE = "show_no_due_date"
CONF_SHOW_AWAITING_TRIGGER = "show_awaiting_trigger"
CONF_CREATE_UNIFIED_LIST = "create_unified_list"
CONF_CREATE_PROJECT_LISTS = "create_project_lists"
CONF_CREATE_ASSIGNEE_LISTS = "create_assignee_lists"
CONF_REFRESH_INTERVAL = "refresh_interval"

DEFAULT_REFRESH_INTERVAL = 900 # seconds - 15 minutes

API_TIMEOUT = 10  # seconds
SERVICE_REDEEM_REWARD = "redeem_reward"
SERVICE_GET_REWARD_WEBHOOK_URL = "get_reward_webhook_url"
REWARD_APPROVED_EVENT = f"{DOMAIN}_reward_redeem_approved"
CONF_MAP_COMPLETION_USER = "map_completion_user"
CONF_USER_MAPPING = "user_mapping"
CONF_UNMAPPED_USER = "unmapped_user"

# Chore history statuses, as defined by the Donetick server (ChoreHistoryStatus)
HISTORY_COMPLETED = 1
HISTORY_PENDING_APPROVAL = 3
