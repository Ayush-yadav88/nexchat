export type Profile={id:string;username:string;display_name:string;bio:string;avatar_path?:string|null};
export type Chat={id:string;title:string|null;is_group:boolean;created_at:string;members:Profile[]};
export type Message={id:string;chat_id:string;sender_id:string;body:string;created_at:string;attachment_path:string|null;attachment_name:string|null};
