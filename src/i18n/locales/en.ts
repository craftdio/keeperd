import type { LanguageMetadata } from '../types';

export const en = {
    translation: {
        ai_domain_layout: {
            studio: {
                settings: 'AI settings and session',
                map: 'Business map',
                current: 'Current diagram · no changes applied',
                candidate: 'Proposed business map · not yet applied',
                coverage:
                    '{{count}} / {{total}} tables · {{links}} relationships',
                assignments: 'Domains and assignments · {{count}} tables',
                adjust: 'Edit this preview',
                adjust_placeholder:
                    'Describe the business boundary or grouping you want to change…',
                session_note:
                    'Edits the preview on the right, including your latest corrections. Continue adjusting while this window is open; closing it clears the conversation. Your saved ERD changes only when you apply.',
                continue: 'Send adjustment',
            },
            execution: {
                title: 'Execution conversation',
                you: 'You',
                initial_request: 'Arrange tables by business domain.',
                raw: 'Prompt and result data',
                result: 'Classification JSON',
                process: 'Started CLI',
                tool_running: 'Running',
                tool_completed: 'Completed',
                tool_requested: 'Requested',
                tool_failed: 'Failed',
                waiting: 'Waiting for the model’s response…',
                truncated: 'The displayed output reached its length limit.',
                prompt: 'Sent prompt',
                turn: 'Turn {{count}}',
                session_help:
                    'The latest 16 runs are kept in this window. This window keeps the work history and sends the previous validated result with each adjustment. Each CLI call starts a new process. Only public output is shown; provider reasoning and credentials are excluded. Some CLIs report output only at completion.',
                stages: {
                    preflight: 'Checking connection',
                    context: 'Checking business context',
                    classification: 'Classifying business domains',
                    validation: 'Validating all table assignments',
                    layout: 'Arranging business centers and details',
                    routing: 'Routing FK connections',
                    ready: 'Preview ready',
                    error: 'Execution failed',
                    cancelled: 'Cancelled',
                },
            },

            placing: 'Placing tables and routing foreign keys…',
            erd_preview: 'ERD preview',
            preview_zoom_in: 'Zoom in preview',
            preview_zoom_out: 'Zoom out preview',
            preview_fit: 'Fit entire ERD',
            preview_help:
                'Drag to pan · scroll to zoom · arrow keys, +/−, 0 to fit. Preview only; your ERD changes when you apply.',

            connection_status: {
                disabled: 'CLI discovery disabled',
                ready: 'Connected',
                detected: 'Installed · authentication checked on use',
                not_configured: 'API key required',
                not_installed: 'CLI not installed',
                auth_required: 'Sign-in or a valid key required',
                account_restricted:
                    'Account unavailable · sign in with another account in Antigravity',
                unsupported:
                    'This CLI version does not support the required execution options',
                error: 'Connection could not be checked; refresh to retry',
            },
            save_key: 'Save key',
            remove_saved_key: 'Remove saved key',
            key_save_failed:
                'The key could not be saved. Check the local server connection.',
            local_key_help:
                'Saved on this computer only. Keys are never included in diagrams or exports. Removing a saved key restores any environment-variable configuration.',
            key_placeholder: 'Enter your API key',
            api_key: 'API key',
            set_key: 'Set key',
            cli_aliases: 'CLI aliases; access is checked on use',
            cli_default: 'CLI default model',
            refresh_connections: 'Refresh',
            discovery_help:
                'Installed CLIs and available API models are detected without generating an AI response.',
            google_login_help:
                'For Google account sign-in, use Antigravity CLI.',
            layout_options: 'Layout options',
            connections: 'Connections',
            choose_available_model:
                'This model or connection is unavailable. Choose another or reconnect.',
            unavailable_selection: 'Unavailable · {{model}}',
            choose_model: 'Choose a connection and model',
            connection_auto: 'Recommended · {{model}}',
            context_model: 'Context-check model',
            context_summary:
                'Context check: {{model}} · only when context is entered',
            title: 'Domain layout',
            description:
                'Group all {{count}} tables by business meaning, share domain colors, and leave space between domains.',
            disclosure:
                'Schema names, comments and relationships are sent through the selected AI connections. Row data is not sent. Your provider’s API charges or CLI account limits apply.',
            include_comments: 'Include table and column comments',
            limits: 'The entire diagram, including hidden tables, must fit both limits: 1,000 tables and 2 MiB of metadata. Omit comments or use a smaller diagram if needed.',
            model: 'Model: {{model}}',
            model_choice: 'Use AI',
            connection_choice: 'Connection',
            model_label: 'Model',
            choose_connection: 'Choose a connection',
            connection_recommended: 'Recommended',
            stored_domains: 'Saved domains',
            incremental_model: 'New-table classification model',
            auto_arrange: 'Arrange schemas and new tables automatically',
            auto_arrange_help:
                'A connected CLI is used by default without applying or saving settings first. New schemas are arranged by business meaning. Existing manual positions and colors are preserved; only new tables move beside related topics. This switch is saved immediately. The connection’s usage limits apply.',
            save_preferences: 'Save settings',
            preferences_saved:
                'Settings saved for this repository. Existing positions were not changed.',
            incremental_running:
                'Arranging the ERD… Click to cancel and review',
            incremental_applied: 'Automatically placed {{count}} tables',
            draft_pending:
                'Name or define the new table to continue automatic layout.',
            incremental_failed: 'Automatic layout needs attention',
            incremental_retry: 'Retry automatic layout',
            retry_saving: 'Retry saving',
            incremental_review:
                '{{count}} new assignments need review. Check their reasons or classify again to correct them.',
            checking: 'Checking AI configuration…',
            key_required:
                'Choose a connection below. Add an API key or sign in to a supported CLI, then refresh.',
            guidance: 'Your request (optional)',
            guidance_ignored:
                'The context was unrelated or unclear, so classification used schema evidence only.',
            guidance_placeholder:
                'For example: keep user high-school education with schools, university majors with higher education, and reusable classifications gray.',
            preserve_areas: 'Keep table positions inside existing Areas',
            area_kept:
                'Tables in existing Areas keep their positions and receive domain colors. Other tables are grouped beside them.',
            area_detached:
                'Rearrange all tables and detach them from existing Areas. Existing Areas and notes stay in place.',
            generating:
                'Classifying business domains… This can take a few minutes.',
            preview: 'Review {{count}} domains before applying',
            taxonomy_help:
                'Reference and taxonomy tables are gray within their supporting domain. Correct any assignment below before applying.',
            taxonomy: 'Taxonomy / reference (gray)',
            low_confidence: 'Needs review',
            domain_for: 'Domain for {{name}}',
            search: 'Search tables',
            cancel: 'Cancel',
            generate: 'Classify domains',
            regenerate: 'Classify again',
            restart: 'Start again from current ERD',
            retry_placement: 'Retry layout calculation',
            apply: 'Apply colors & layout',
            saving: 'Saving…',
            errors: {
                AI_LAYOUT_PLACEMENT_FAILED:
                    'Could not compute the complete layout. Retry; your ERD has not changed.',
                AI_LAYOUT_UPSTREAM_ERROR:
                    'The AI provider could not process the request. Try again later.',
                AI_LAYOUT_CLI_FAILED:
                    'The CLI could not finish. Sign in to the CLI and retry.',
                AI_LAYOUT_CLI_UNSUPPORTED:
                    'This CLI version lacks required execution options. Update it or choose another connection.',
                AI_LAYOUT_CANCELLED:
                    'Automatic classification was cancelled. Review the layout or retry new tables. If saving had already begun, use Undo to restore the previous positions.',
                AI_LAYOUT_CONTEXT_CHECK_FAILED:
                    'Could not check business context. Retry or leave it blank.',
                AI_LAYOUT_CONFIG_ERROR:
                    'Cannot read AI configuration. Use the local KeepERD server and check its environment.',
                AI_LAYOUT_KEY_REQUIRED:
                    'Configure an API key or CLI connection.',
                AI_LAYOUT_RATE_LIMITED:
                    'The selected connection reached a request or usage limit. Check its account and retry later.',
                AI_LAYOUT_ACCESS_DENIED:
                    'Sign in to the selected connection again, or check its API key and permissions.',
                AI_LAYOUT_ACCOUNT_RESTRICTED:
                    'This account cannot use the selected AI connection. Sign in with an eligible account in Antigravity, then refresh Connections.',
                AI_LAYOUT_MODEL_UNAVAILABLE:
                    'Choose an available model for this connection.',
                AI_LAYOUT_BUSY:
                    'An AI layout request is already running. Wait for it to finish.',
                AI_LAYOUT_TOO_LARGE:
                    'The request exceeds 1,000 tables or 2 MiB of metadata. Turn off comments or use a smaller diagram.',
                AI_LAYOUT_INVALID_INPUT:
                    'Schema metadata is invalid or exceeds the supported limits (1,000 tables).',
                AI_LAYOUT_CONTEXT_TOO_LARGE:
                    'The schema, preview and conversation exceed the AI input budget even without optional comments. Shorten the request, apply the current preview and start a new conversation, or use a smaller diagram. No tables were omitted and no AI call was made.',
                AI_LAYOUT_CONTEXT_CHECK_TOO_LARGE:
                    'The schema and business context exceed the context-check budget. Clear the optional business context or use a smaller diagram. No AI call was made.',
                AI_LAYOUT_INCOMPLETE:
                    'The classification did not complete. Try a smaller diagram.',
                AI_LAYOUT_REFUSED:
                    'The model declined to classify this schema.',
                AI_LAYOUT_INVALID_RESULT:
                    'The classification is incomplete or invalid. Generate it again.',
                AI_LAYOUT_UNAVAILABLE:
                    'The AI request timed out or could not connect. Try again later.',
                AI_LAYOUT_STALE:
                    'The diagram changed after classification started. Choose “Start again from current ERD” to use its current contents.',
                AI_LAYOUT_SAVE_FAILED:
                    'The layout could not be saved. Check the workspace connection before continuing.',
                AI_LAYOUT_FAILED:
                    'Could not generate a domain layout. Check the server configuration and try again.',
            },
        },
        editor_sidebar: {
            new_diagram: 'New',
            browse: 'Open',
            tables: 'Tables',
            refs: 'Refs',
            dependencies: 'Dependencies',
            custom_types: 'Custom Types',
            visuals: 'Visuals',
        },
        menu: {
            actions: {
                actions: 'Actions',
                new: 'New...',
                browse: 'All Databases...',
                save: 'Save',
                import: 'Import',
                export_sql: 'Export SQL',
                export_as: 'Export as',
                delete_diagram: 'Delete',
            },
            edit: {
                edit: 'Edit',
                undo: 'Undo',
                redo: 'Redo',
                clear: 'Clear',
            },
            view: {
                view: 'View',
                show_sidebar: 'Show Sidebar',
                hide_sidebar: 'Hide Sidebar',
                hide_cardinality: 'Hide Cardinality',
                show_cardinality: 'Show Cardinality',
                hide_field_attributes: 'Hide Field Attributes',
                show_field_attributes: 'Show Field Attributes',
                zoom_on_scroll: 'Zoom on Scroll',
                show_views: 'Database Views',
                theme: 'Theme',
                show_dependencies: 'Show Dependencies',
                hide_dependencies: 'Hide Dependencies',
                show_minimap: 'Show Mini Map',
                hide_minimap: 'Hide Mini Map',
            },
            backup: {
                backup: 'Backup',
                export_diagram: 'Export Diagram',
                restore_diagram: 'Restore Diagram',
            },
            help: {
                help: 'Help',
                docs_website: 'Docs',
                join_discord: 'Join us on Discord',
            },
        },

        delete_diagram_alert: {
            title: 'Delete Diagram',
            description:
                'This action cannot be undone. This will permanently delete the diagram.',
            cancel: 'Cancel',
            delete: 'Delete',
        },

        clear_diagram_alert: {
            title: 'Clear Diagram',
            description:
                'This action cannot be undone. This will permanently delete all the data in the diagram.',
            cancel: 'Cancel',
            clear: 'Clear',
        },

        reorder_diagram_alert: {
            title: 'Auto Arrange Diagram',
            description:
                'This action will rearrange all tables in the diagram. Do you want to continue?',
            reorder: 'Auto Arrange',
            cancel: 'Cancel',
        },

        copy_to_clipboard_toast: {
            unsupported: {
                title: 'Copy failed',
                description: 'Clipboard not supported.',
            },
            failed: {
                title: 'Copy failed',
                description: 'Something went wrong. Please try again.',
            },
        },

        theme: {
            system: 'System',
            light: 'Light',
            dark: 'Dark',
        },

        zoom: {
            on: 'On',
            off: 'Off',
        },

        last_saved: 'Last saved',
        saved: 'Saved',
        loading_diagram: 'Loading diagram...',
        deselect_all: 'Deselect All',
        select_all: 'Select All',
        clear: 'Clear',
        show_more: 'Show More',
        show_less: 'Show Less',
        copy_to_clipboard: 'Copy to Clipboard',
        copied: 'Copied!',

        side_panel: {
            view_all_options: 'View all Options...',
            tables_section: {
                tables: 'Tables',
                add_table: 'Add Table',
                add_view: 'Add View',
                filter: 'Filter',
                collapse: 'Collapse All',
                clear: 'Clear Filter',
                no_results: 'No tables found matching your filter.',
                show_list: 'Show Table List',
                show_dbml: 'Show DBML Editor',
                all_hidden: 'All tables are hidden',
                show_all: 'Show all',

                table: {
                    fields: 'Fields',
                    nullable: 'Nullable?',
                    primary_key: 'Primary Key',
                    indexes: 'Indexes',
                    check_constraints: 'Check Constraints',
                    comments: 'Comments',
                    no_comments: 'No comments',
                    add_field: 'Add Field',
                    add_index: 'Add Index',
                    add_check: 'Add Check',
                    index_select_fields: 'Select fields',
                    no_types_found: 'No types found',
                    field_name: 'Name',
                    field_type: 'Type',
                    field_actions: {
                        title: 'Field Attributes',
                        unique: 'Unique',
                        auto_increment: 'Auto Increment',
                        character_length: 'Max Length',
                        precision: 'Precision',
                        scale: 'Scale',
                        comments: 'Comments',
                        no_comments: 'No comments',
                        default_value: 'Default Value',
                        no_default: 'No default',
                        delete_field: 'Delete Field',
                    },
                    index_actions: {
                        title: 'Index Attributes',
                        name: 'Name',
                        unique: 'Unique',
                        index_type: 'Index Type',
                        delete_index: 'Delete Index',
                    },
                    check_constraint_actions: {
                        title: 'Check Constraint',
                        expression: 'Expression',
                        delete: 'Delete Check Constraint',
                    },
                    table_actions: {
                        title: 'Table Actions',
                        change_schema: 'Change Schema',
                        add_field: 'Add Field',
                        add_index: 'Add Index',
                        duplicate_table: 'Duplicate Table',
                        delete_table: 'Delete Table',
                    },
                },
                empty_state: {
                    title: 'No tables',
                    description: 'Create a table to get started',
                },
            },
            refs_section: {
                refs: 'Refs',
                filter: 'Filter',
                collapse: 'Collapse All',
                add_relationship: 'Add Relationship',
                relationships: 'Relationships',
                dependencies: 'Dependencies',
                relationship: {
                    relationship: 'Relationship',
                    primary: 'Primary Table',
                    foreign: 'Related Table',
                    cardinality: 'Cardinality',
                    delete_relationship: 'Delete',
                    switch_tables: 'Switch Tables',
                    relationship_actions: {
                        title: 'Actions',
                        delete_relationship: 'Delete',
                    },
                },
                dependency: {
                    dependency: 'Dependency',
                    table: 'Table',
                    dependent_table: 'Dependent View',
                    delete_dependency: 'Delete',
                    dependency_actions: {
                        title: 'Actions',
                        delete_dependency: 'Delete',
                    },
                },
                empty_state: {
                    title: 'No relationships',
                    description: 'Create a relationship to get started',
                },
            },

            areas_section: {
                areas: 'Areas',
                add_area: 'Add Area',
                filter: 'Filter',
                clear: 'Clear Filter',
                no_results: 'No areas found matching your filter.',

                area: {
                    area_actions: {
                        title: 'Area Actions',
                        edit_name: 'Edit Name',
                        delete_area: 'Delete Area',
                    },
                },
                empty_state: {
                    title: 'No areas',
                    description: 'Create an area to get started',
                },
            },

            visuals_section: {
                visuals: 'Visuals',
                tabs: {
                    areas: 'Areas',
                    notes: 'Notes',
                },
            },

            notes_section: {
                filter: 'Filter',
                add_note: 'Add Note',
                no_results: 'No notes found',
                clear: 'Clear Filter',
                empty_state: {
                    title: 'No Notes',
                    description:
                        'Create a note to add text annotations on the canvas',
                },
                note: {
                    empty_note: 'Empty note',
                    note_actions: {
                        title: 'Note Actions',
                        edit_content: 'Edit Content',
                        delete_note: 'Delete Note',
                    },
                },
            },

            custom_types_section: {
                custom_types: 'Custom Types',
                filter: 'Filter',
                clear: 'Clear Filter',
                no_results: 'No custom types found matching your filter.',
                new_type: 'New Type',
                empty_state: {
                    title: 'No custom types',
                    description:
                        'Custom types will appear here when they are available in your database',
                },
                custom_type: {
                    kind: 'Kind',
                    enum_values: 'Enum Values',
                    composite_fields: 'Fields',
                    no_fields: 'No fields defined',
                    no_values: 'No enum values defined',
                    field_name_placeholder: 'Field name',
                    field_type_placeholder: 'Select type',
                    add_field: 'Add Field',
                    no_fields_tooltip: 'No fields defined for this custom type',
                    custom_type_actions: {
                        title: 'Actions',
                        highlight_fields: 'Highlight Fields',
                        clear_field_highlight: 'Clear Highlight',
                        delete_custom_type: 'Delete',
                    },
                    delete_custom_type: 'Delete Type',
                },
            },
        },

        toolbar: {
            zoom_in: 'Zoom In',
            zoom_out: 'Zoom Out',
            save: 'Save',
            show_all: 'Show All',
            undo: 'Undo',
            redo: 'Redo',
            reorder_diagram: 'Auto Arrange Diagram',
            highlight_overlapping_tables: 'Highlight Overlapping Tables',
            clear_custom_type_highlight: 'Clear highlight for "{{typeName}}"',
            custom_type_highlight_tooltip:
                'Highlighting "{{typeName}}" - Click to clear',
            filter: 'Filter Tables',
        },

        new_diagram_dialog: {
            database_selection: {
                title: 'What is your Database?',
                description:
                    'Each database has its own unique features and capabilities.',
                check_examples_long: 'Check Examples',
                check_examples_short: 'Examples',
            },

            import_database: {
                title: 'Import your Database',
                database_edition: 'Database Edition:',
                step_1: 'Run this script in your database:',
                step_2: 'Paste the script result into this modal →',
                script_results_placeholder: 'Script results here...',
                ssms_instructions: {
                    button_text: 'SSMS Instructions',
                    title: 'Instructions',
                    step_1: 'Go to Tools > Options > Query Results > SQL Server.',
                    step_2: 'If you\'re using "Results to Grid," change the Maximum Characters Retrieved for Non-XML data (set to 9999999).',
                },
                instructions_link: 'Need help? Watch how',
                check_script_result: 'Check Script Result',
            },

            cancel: 'Cancel',
            import_from_file: 'Import from File',
            back: 'Back',
            empty_diagram: 'Empty database',
            continue: 'Continue',
            import: 'Import',
        },

        open_diagram_dialog: {
            title: 'Open Database',
            description: 'Select a diagram to open from the list below.',
            table_columns: {
                name: 'Name',
                created_at: 'Created at',
                last_modified: 'Last modified',
                tables_count: 'Tables',
            },
            cancel: 'Cancel',
            open: 'Open',
            new_database: 'New Database',

            diagram_actions: {
                open: 'Open',
                duplicate: 'Duplicate',
                delete: 'Delete',
            },
        },

        export_sql_dialog: {
            title: 'Export SQL',
            description:
                'Export your diagram schema to {{databaseType}} script',
            close: 'Close',
            loading: {
                text: 'AI is generating SQL for {{databaseType}}...',
                description: 'This should take up to 30 seconds.',
            },
            error: {
                message:
                    'Error generating SQL script. Please try again later or <0>contact us</0>.',
                description:
                    'Feel free to use your OPENAI_TOKEN, see the manual <0>here</0>.',
            },
        },

        create_relationship_dialog: {
            title: 'Create Relationship',
            primary_table: 'Primary Table',
            primary_field: 'Primary Field',
            referenced_table: 'Referenced Table',
            referenced_field: 'Referenced Field',
            primary_table_placeholder: 'Select table',
            primary_field_placeholder: 'Select field',
            referenced_table_placeholder: 'Select table',
            referenced_field_placeholder: 'Select field',
            no_tables_found: 'No tables found',
            no_fields_found: 'No fields found',
            create: 'Create',
            cancel: 'Cancel',
        },

        import_database_dialog: {
            title: 'Import to Current Diagram',
            override_alert: {
                title: 'Import Database',
                content: {
                    alert: 'Importing this diagram will affect existing tables and relationships.',
                    new_tables:
                        '<bold>{{newTablesNumber}}</bold> new tables will be added.',
                    new_relationships:
                        '<bold>{{newRelationshipsNumber}}</bold> new relationships will be created.',
                    tables_override:
                        '<bold>{{tablesOverrideNumber}}</bold> tables will be overwritten.',
                    proceed: 'Do you want to proceed?',
                },
                import: 'Import',
                cancel: 'Cancel',
            },
        },

        export_image_dialog: {
            title: 'Export Image',
            description: 'Choose the scale factor for export:',
            scale_1x: '1x (Low Quality)',
            scale_2x: '2x (Normal Quality)',
            scale_4x: '4x (Best Quality)',
            cancel: 'Cancel',
            export: 'Export',
            advanced_options: 'Advanced Options',
            pattern: 'Include background pattern',
            pattern_description: 'Add subtle grid pattern to background.',
            transparent: 'Transparent background',
            transparent_description: 'Remove background color from image.',
        },

        new_table_schema_dialog: {
            title: 'Select Schema',
            description:
                'Multiple schemas are currently displayed. Select one for the new table.',
            cancel: 'Cancel',
            confirm: 'Confirm',
        },

        update_table_schema_dialog: {
            title: 'Change Schema',
            description: 'Update table "{{tableName}}" schema',
            cancel: 'Cancel',
            confirm: 'Change',
        },

        create_table_schema_dialog: {
            title: 'Create New Schema',
            description:
                'No schemas exist yet. Create your first schema to organize your tables.',
            create: 'Create',
            cancel: 'Cancel',
        },

        star_us_dialog: {
            title: 'Help us improve!',
            description:
                "Would you like to star us on GitHub? It's just a click away!",
            close: 'Not now',
            confirm: 'Of course!',
        },
        export_diagram_dialog: {
            title: 'Export Diagram',
            description: 'Choose the format for export:',
            format_json: 'JSON',
            cancel: 'Cancel',
            export: 'Export',
            error: {
                title: 'Error exporting diagram',
                description:
                    'Something went wrong. Need help? https://github.com/craftdio/keeperd/issues',
            },
        },

        import_diagram_dialog: {
            title: 'Import Diagram',
            description: 'Import a diagram from a JSON file.',
            cancel: 'Cancel',
            import: 'Import',
            error: {
                title: 'Error importing diagram',
                description:
                    'The diagram JSON is invalid. Please check the JSON and try again. Need help? https://github.com/craftdio/keeperd/issues',
            },
        },

        import_dbml_dialog: {
            example_title: 'Import Example DBML',
            title: 'Import DBML',
            description: 'Import a database schema from DBML format.',
            import: 'Import',
            cancel: 'Cancel',
            skip_and_empty: 'Skip & Empty',
            show_example: 'Show Example',
            error: {
                title: 'Error importing DBML',
                description: 'Failed to parse DBML. Please check the syntax.',
            },
        },
        relationship_type: {
            one_to_one: 'One to One',
            one_to_many: 'One to Many',
            many_to_one: 'Many to One',
            many_to_many: 'Many to Many',
        },

        canvas_context_menu: {
            new_table: 'New Table',
            new_view: 'New View',
            new_relationship: 'New Relationship',
            new_area: 'New Area',
            new_note: 'New Note',
        },

        table_node_context_menu: {
            edit_table: 'Edit Table',
            duplicate_table: 'Duplicate Table',
            delete_table: 'Delete Table',
            add_relationship: 'Add Relationship',
            move_to_area: 'Move to Area',
            no_area: 'No Area',
        },

        color_picker: {
            choose_color: 'Choose color',
            hex_color: 'HEX color',
            invalid_hex: 'Enter a 6-digit HEX color (RRGGBB).',
            apply: 'Apply',
            cancel: 'Cancel',
            mixed: 'Mixed colors',
            current: 'Current',
            preview: 'Preview',
            presets: 'Preset colors',
            hue: 'Hue',
            saturation_brightness: 'Saturation and brightness',
            saturation: 'saturation',
            brightness: 'brightness',
        },

        selected_table_colors: {
            count: 'Selected tables: {{count}}',
            mixed: 'Mixed colors',
        },

        canvas: {
            all_tables_hidden: 'All tables are hidden',
            show_all_tables: 'Show all',
        },

        canvas_filter: {
            title: 'Filter Tables',
            search_placeholder: 'Search tables...',
            group_by_schema: 'Group by Schema',
            group_by_area: 'Group by Area',
            no_tables_found: 'No tables found',
            empty_diagram_description: 'Create a table to get started',
            no_tables_description: 'Try adjusting your search or filter',
            clear_filter: 'Clear filter',
        },

        snap_to_grid_tooltip: 'Snap to Grid (Hold {{key}})',

        tool_tips: {
            double_click_to_edit: 'Double-click to edit',
        },

        language_select: {
            change_language: 'Language',
        },

        on: 'On',
        off: 'Off',
    },
};

export const enMetadata: LanguageMetadata = {
    name: 'English',
    nativeName: 'English',
    code: 'en',
};
